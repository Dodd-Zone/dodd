// The logic of the git guard (git-guard.mjs): find each git invocation in a Bash or
// PowerShell command, work out the directory it runs in, and decide whether it is a
// mutating git command inside a protected checkout. Pure apart from the file-system
// checks, which are injectable so the selftest runs Windows cases on any OS.
//
// Protected checkouts come from three places:
//   1. <DODD_HOME>/profiles/*.yaml: each repo's `protected` list and its `base` clone
//      (a repo with `landing: ff-main`, the workspace, has no protected base).
//   2. Built in: the prod core and prod pack checkouts beside the workspace,
//      <DODD_HOME>/../dodd-core and every folder in <DODD_HOME>/../packages, and, in the
//      versions layout, every release folder and store under <DODD_HOME>/../versions.
//   3. DODD_PROTECTED_PATHS: extra paths, separated by semicolons.
// The workspace itself (DODD_HOME) is never protected: it commits to main by rule.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { onlyFromPath } from "../../../packages/core-lib/src/program-paths.mjs";
import { remoteParts, repoFromRemoteUrl, trimRepoEnding } from "../../../packages/core-lib/src/repo-url.mjs";
import { askText, exactCommand } from "./guard-answers.mjs";
import { innerCommands, namesSet, powershellStart, quotesRead, readable, withVariables } from "./guard-shell.mjs";

// The hook runs in the folder of the session, which can be somebody else's repository: git and gh come from PATH.
onlyFromPath();

/** Subcommands denied in a protected checkout: they change its files, its index, HEAD or a ref. `branch` is denied only
 *  with a mutating flag or a branch name; `restore` is here because it is `checkout -- <file>`. */
export const DENIED = new Set([
  "switch", "checkout", "merge", "rebase", "reset", "commit", "push", "pull", "cherry-pick",
  "revert", "stash", "clean", "am", "apply", "restore",
]);

/** The words of a subcommand that are no options, without the value of an option in `withValue`. */
const plainWords = (args, withValue = []) => args.filter((a, i) => !a.startsWith("-") && !withValue.includes(args[i - 1]));
/** The words without redirects, also one that a word ends with (`2>/dev/null`, `> file`, `status>file`), and without the bracket of a block. */
const withoutRedirects = (args) => args
  .filter((a, i) => !/[<>]$/.test(args[i - 1] ?? ""))
  .map((a) => a.replace(/^[\d*](?=[<>])/, "").replace(/[<>][^]*$/, "").replace(/\}$/, ""))
  .filter(Boolean);
const dryRun = (args) => {
  const end = args.indexOf("--");
  const options = end < 0 ? args : args.slice(0, end);
  return options.some((a) => a === "--dry-run" || (/^-[a-zA-Z]+$/.test(a) && a.includes("n"))) && !options.includes("--no-dry-run");
};
/** The other subcommands that change a checkout: whether this form does. A form that isn't known counts as a change. */
const CHANGES = {
  ...Object.fromEntries([
    "update-ref", "checkout-index", "filter-branch", "fast-import", "quiltimport", "citool",
    "merge-index", "merge-one-file", "merge-recursive", "merge-recursive-ours", "merge-recursive-theirs", "merge-subtree", "merge-resolve", "merge-octopus",
  ].map((sub) => [sub, () => true])),
  mergetool: (args) => !args.includes("--tool-help"),
  add: (args) => !dryRun(args),
  stage: (args) => !dryRun(args),
  rm: (args) => !dryRun(args),
  mv: (args) => !dryRun(args),
  "read-tree": (args) => !dryRun(args),
  // Without a file and another option it only looks at the files again, as `git status` does.
  "update-index": (args) => !args.length || !args.every((a) => /^(?:-q|--refresh|--really-refresh|--ignore-submodules|--ignore-missing|--unmerged|--show-index-version)$/.test(a)),
  "symbolic-ref": (args) => args.some((a) => /^--d[a-z]*$/.test(a) || (/^-[a-zA-Z]+$/.test(a) && a.includes("d"))) || plainWords(args).length > 1,
  submodule: (args) => !["status", "summary", "foreach", undefined].includes(plainWords(args)[0]),
  bisect: (args) => !["log", "view", "visualize", "terms", "help", undefined].includes(args[0]),
  notes: (args) => {
    const action = plainWords(args, ["--ref"])[0];
    return !["list", "show", "get-ref", undefined].includes(action) && !(action === "prune" && dryRun(args));
  },
  replace: (args) => args.length > 0 && !args.some((a) => /^(?:-l|--list|--format(?:=.*)?)$/.test(a)),
  "sparse-checkout": (args) => !["list", "check-rules", undefined].includes(plainWords(args)[0]),
  "merge-file": (args) => !args.some((a) => /^-q*p[pq]*$/.test(a) || a === "--stdout"),
  refs: (args) => plainWords(args)[0] === "migrate",
  replay: (args) => !args.includes("--ref-action=print"),
};

/** `git branch` flags that only list. A branch name with none of these creates a branch. */
const BRANCH_LIST_FLAGS = new Set([
  "-l", "--list", "-a", "--all", "-r", "--remotes", "-v", "-vv", "--verbose", "--show-current",
  "--contains", "--no-contains", "--merged", "--no-merged", "--points-at", "--sort", "--format",
  "--column", "--no-column", "--color", "--no-color", "-i", "--ignore-case", "--abbrev", "--no-abbrev",
]);
const BRANCH_MUTATING_FLAGS = new Set([
  "-d", "-D", "--delete", "-m", "-M", "--move", "-c", "-C", "--copy", "-f", "--force",
  "-u", "--set-upstream-to", "--unset-upstream", "--edit-description", "-t", "--track", "--no-track",
]);

/** Explicit listing modes and modifiers accepted by git tag. */
const TAG_LIST_MODES = new Set([
  "-l", "--list", "--contains", "--no-contains", "--merged", "--no-merged", "--points-at",
]);
const TAG_LIST_OPTIONS = new Set([
  "--sort", "--format", "--column", "--no-column", "--color", "--no-color", "-i", "--ignore-case",
]);

/** git global options that take a separate value (`git -c k=v status`). */
const GLOBAL_WITH_VALUE = new Set(["-c", "--exec-path", "--namespace", "--config-env", "--super-prefix", "--list-cmds", "--attr-source"]);

// ---------------------------------------------------------------------------
// Tokenizer: words and control operators, with quotes, for bash and PowerShell
// ---------------------------------------------------------------------------

/**
 * Split a command line into tokens: { w: word } or { op: "&&" | "||" | ";" | "|" | "&" | "\n" | "(" | ")" }.
 * Single and double quotes group (no expansion is tracked). A backslash escapes the next
 * character only before a quote or space, so Windows paths keep their backslashes.
 * A backtick escapes the next character (PowerShell). `$( ... )` is kept inside the word.
 */
export function tokenize(src) {
  const out = [];
  let cur = "";
  let has = false;
  const push = () => {
    if (has) out.push({ w: cur });
    cur = "";
    has = false;
  };
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if ((c === "<" && src[i + 1] === "<" && src[i + 2] !== "<") || (c === "@" && (src[i + 1] === "'" || src[i + 1] === '"') && /^\r?\n/.test(src.slice(i + 2)))) {
      // A heredoc (<<EOF, <<'EOF', <<-EOF) or a PowerShell here-string (@' ... '@):
      // its body is data, not commands. Skip from the next newline to the closing line.
      push();
      let close;
      let j;
      if (c === "@") {
        close = (line) => line.startsWith(src[i + 1] + "@");
        j = i + 2;
      } else {
        const m = /^<<-?\s*(['"]?)([A-Za-z0-9_.-]+)\1/.exec(src.slice(i));
        if (!m) {
          cur += "<<";
          has = true;
          i++;
          continue;
        }
        const tag = m[2];
        close = (line) => line.trim() === tag;
        j = i + m[0].length;
        // The rest of this line (e.g. `| git commit -F -`, `)"`) is still command text.
        const nl = src.indexOf("\n", j);
        const restOfLine = nl < 0 ? src.slice(j) : src.slice(j, nl);
        const bodyEnd = (() => {
          if (nl < 0) return src.length;
          let k = nl + 1;
          while (k < src.length) {
            const e = src.indexOf("\n", k);
            const line = e < 0 ? src.slice(k) : src.slice(k, e);
            if (close(line)) return e < 0 ? src.length : e;
            if (e < 0) return src.length;
            k = e + 1;
          }
          return src.length;
        })();
        out.push(...tokenize(restOfLine));
        i = bodyEnd - 1;
        continue;
      }
      let k = src.indexOf("\n", j) + 1;
      let endAt = src.length;
      while (k > 0 && k < src.length) {
        const e = src.indexOf("\n", k);
        const line = e < 0 ? src.slice(k) : src.slice(k, e);
        if (close(line)) {
          endAt = k + 2;
          break;
        }
        if (e < 0) break;
        k = e + 1;
      }
      cur = "<here-string>";
      has = true;
      i = endAt - 1;
      continue;
    }
    if (c === "'" || c === '"') {
      // Find the closing quote; inside double quotes skip \" and `" escapes.
      let end = i + 1;
      for (; end < src.length; end++) {
        if (src[end] === c) break;
        if (c === '"' && (src[end] === "\\" || src[end] === "`") && src[end + 1] === '"') end++;
      }
      // No closing quote (a message with a stray apostrophe): the rest is one word.
      // The git directory and subcommand come before it, so they are already read.
      cur += src.slice(i + 1, end).replace(/[\\`]"/g, '"');
      has = true;
      i = end;
      continue;
    }
    if (c === "\\" && (src[i + 1] === '"' || src[i + 1] === "'" || src[i + 1] === " ")) {
      cur += src[i + 1];
      has = true;
      i++;
      continue;
    }
    if (c === "\\" && src[i + 1] === "\n") {
      i++;
      continue;
    }
    if (c === "`" && i + 1 < src.length) {
      if (src[i + 1] === "\n") {
        i++;
        continue;
      }
      cur += src[i + 1];
      has = true;
      i++;
      continue;
    }
    if (c === "$" && src[i + 1] === "(") {
      // Command substitution: keep it in the word, balanced.
      let depth = 0;
      let j = i + 1;
      for (; j < src.length; j++) {
        if (src[j] === "(") depth++;
        else if (src[j] === ")" && --depth === 0) break;
      }
      cur += src.slice(i, j + 1);
      has = true;
      i = j;
      continue;
    }
    if (c === "#" && !has) {
      // A comment runs to the end of the line.
      const nl = src.indexOf("\n", i);
      if (nl < 0) break;
      i = nl - 1;
      continue;
    }
    if (c === " " || c === "\t" || c === "\r") {
      push();
      continue;
    }
    const two = src.slice(i, i + 2);
    if (two === "&&" || two === "||") {
      push();
      out.push({ op: two });
      i++;
      continue;
    }
    if (c === ";" || c === "|" || c === "\n" || c === "(" || c === ")" || c === "{" || c === "}") {
      // `{`/`}` group like `(`/`)` for this purpose; `2>&1` style redirects stay words.
      if ((c === "{" || c === "}") && has) {
        cur += c;
        continue;
      }
      push();
      out.push({ op: c === "{" ? "(" : c === "}" ? ")" : c });
      continue;
    }
    if (c === "&") {
      if (has && /[<>]$/.test(cur)) {
        cur += c; // 2>&1
        continue;
      }
      push();
      // PowerShell call operator `& git ...`: a word position marker, not a separator.
      out.push({ op: "&" });
      continue;
    }
    cur += c;
    has = true;
  }
  push();
  return out;
}

/** Group tokens into simple commands: [{ words, sep }] where sep is the operator after it. */
export function splitCommands(tokens) {
  const cmds = [];
  let words = [];
  for (const t of tokens) {
    if (t.w !== undefined) {
      words.push(t.w);
      continue;
    }
    if (t.op === "&" && words.length === 0) continue; // PowerShell `& git ...`
    if (t.op === "(") {
      if (words.length) cmds.push({ words, sep: ";" });
      words = [];
      cmds.push({ open: true });
      continue;
    }
    if (t.op === ")") {
      if (words.length) cmds.push({ words, sep: ";" });
      words = [];
      cmds.push({ close: true });
      continue;
    }
    if (words.length) cmds.push({ words, sep: t.op });
    else if (cmds.length && cmds[cmds.length - 1].words) cmds[cmds.length - 1].sep = t.op;
    words = [];
  }
  if (words.length) cmds.push({ words, sep: ";" });
  return cmds;
}

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

/** Path helpers for one flavour: Windows (case-insensitive, drive letters, git-bash /c/ paths) or POSIX. */
export function pathFlavor(win) {
  const p = win ? path.win32 : path.posix;
  const toNative = (s) => {
    let x = String(s);
    if (win) {
      const m = /^\/(?:mnt\/)?([a-zA-Z])(?:\/|$)(.*)$/.exec(x);
      if (m) x = `${m[1].toUpperCase()}:/${m[2]}`;
      x = x.replace(/\//g, "\\");
    }
    return x;
  };
  const resolve = (base, s) => p.resolve(toNative(base), toNative(s));
  const key = (s) => {
    let x = p.resolve(toNative(s));
    if (win) x = x.toLowerCase();
    return x.replace(/[\\/]+$/, "");
  };
  /** Is `dir` the same as, or inside, `root`? Segment-wise, so `dodd` is not a prefix of `dodd-core`. */
  const inside = (dir, root) => {
    const d = key(dir);
    const r = key(root);
    if (d === r) return true;
    const rel = p.relative(r, d);
    return rel !== "" && !rel.startsWith("..") && !p.isAbsolute(rel);
  };
  return { p, win, toNative, resolve, key, inside };
}

/** Expand ~, $VAR, ${VAR} and $env:VAR. Returns null when something cannot be expanded. */
export function expandWord(word, env, home) {
  if (word.includes("$(") || word.includes("`")) return null;
  let s = word;
  if (s === "~" || s.startsWith("~/") || s.startsWith("~\\")) s = home + s.slice(1);
  let failed = false;
  s = s.replace(/\$env:([A-Za-z_][A-Za-z0-9_]*)|\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g, (_m, a, b, c) => {
    const name = a || b || c;
    const v = env[name] ?? (a ? Object.entries(env).find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1] : undefined);
    if (v === undefined || v === "") failed = true;
    return v ?? "";
  });
  if (failed) return null;
  return s;
}

// ---------------------------------------------------------------------------
// Finding git invocations and their directories
// ---------------------------------------------------------------------------

const CD_COMMANDS = new Set(["cd", "chdir", "pushd", "set-location", "sl", "push-location"]);
const POP_COMMANDS = new Set(["popd", "pop-location"]);
const WRAPPERS = new Set(["command", "builtin", "exec", "nohup", "time", "sudo", "env", "nice"]);
/** These too, but a `cd` behind one may move nothing (`plain` in findGitInvocations). */
const MORE_WRAPPERS = new Set(["!", "timeout", "xargs", "watch", "winpty", "stdbuf", "setsid"]);
const SHELLS = new Set(["bash", "sh", "zsh", "bash.exe", "sh.exe"]);
const POWERSHELLS = new Set(["powershell", "pwsh", "powershell.exe", "pwsh.exe"]);
const CMDS = new Set(["cmd", "cmd.exe"]);
/** The option behind which a shell gets its command, in its plain spelling. */
const GIVEN_RE = /^(?:-c|-command|--command)$/i;

const baseName = (w) => w.replace(/^.*[\\/]/, "").toLowerCase();
const isGit = (w) => {
  const b = baseName(w);
  return b === "git" || b === "git.exe";
};

/** The names in a folder, read once for each command: a long one can ask for the same folder many times. */
const namesOnce = () => {
  const known = new Map();
  return (d) => known.get(d) ?? known.set(d, fs.readdirSync(d)).get(d);
};

/**
 * Every git invocation in `command`, with the directory it runs in.
 * Returns [{ dir, args, sub, raw }] where dir is null when it cannot be worked out.
 * Throws on input it cannot parse (the caller fails open).
 * Some spellings can be read in two ways: `cd app*` fails when nothing matches, `cd /d x` works in cmd only, and a `cd`
 * behind `timeout` moves nothing. Then both count: `plain` reads them as if the shell didn't know them.
 */
export function findGitInvocations(command, { cwd, env = process.env, home = os.homedir(), win = process.platform === "win32", exists = fs.existsSync, readDir = namesOnce(), depth = 0, plain = false, inCmd = false } = {}) {
  const fl = pathFlavor(win);
  const found = [];
  const cmds = splitCommands(tokenize(command));
  let dir = cwd;
  let prevDir = cwd;
  const stack = [];
  const scopes = [];
  let skipChain = false; // after a failed cd joined by &&
  let twoWays = false; // a spelling that `plain` reads in another way

  /** The one folder that a path with a wildcard stands for, or null when there is none, or more than one. */
  const matchOf = (target) => {
    if (target.length > 1000) return null;
    const parts = target.split(/[\\/]+/);
    const first = parts.findIndex((p) => /[*?[]/.test(p));
    let at = resolveDir(parts.slice(0, first).join("/") + (first ? "/" : "."));
    try {
      for (const part of parts.slice(first)) {
        if (at === null || !part) continue;
        if ((part.match(/\*/g) ?? []).length > 4) return null;
        if (!/[*?[]/.test(part) || exists(fl.p.join(at, part))) {
          at = fl.p.join(at, part);
          continue;
        }
        // Each text between two stars is looked for once, from the left: trying every place of each takes seconds for long names.
        const texts = part.replace(/[.+^${}()|\\]/g, "\\$&").replaceAll("[!", "[^").replaceAll("?", ".").split(/\*+/);
        const body = texts.map((t, i) => (i === 0 ? t : i === texts.length - 1 ? `.*${t}` : `(?=(.*?${t}))\\${i}`)).join("");
        const re = new RegExp(`^${part.startsWith(".") ? "" : "(?!\\.)"}${body}$`, win ? "i" : "");
        const names = readDir(at).filter((n) => re.test(n));
        if (names.length !== 1) return null;
        at = fl.p.join(at, names[0]);
      }
      return at !== null && exists(at) ? at : null;
    } catch {
      return null; // no such folder, or no pattern
    }
  };
  const resolveDir = (target) => {
    if (dir === null) return null;
    const ex = expandWord(target, env, home);
    if (ex === null) return null;
    return fl.resolve(dir, ex);
  };

  for (const c of cmds) {
    if (c.open) {
      scopes.push(dir);
      continue;
    }
    if (c.close) {
      if (scopes.length) dir = scopes.pop();
      continue;
    }
    if (skipChain) {
      skipChain = c.sep === "&&";
      continue;
    }
    // Counted, not taken off one by one: that would move the whole list each time, seconds for a very long command.
    let at = 0;
    // Leading VAR=value assignments (bash) and wrappers.
    let gitDirEnv = null;
    let workTreeEnv = null;
    while (at < c.words.length) {
      const m = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(c.words[at]);
      if (m) {
        if (m[1] === "GIT_DIR") gitDirEnv = m[2];
        if (m[1] === "GIT_WORK_TREE") workTreeEnv = m[2];
        at++;
        continue;
      }
      const more = !plain && MORE_WRAPPERS.has(baseName(c.words[at]));
      if ((more || WRAPPERS.has(baseName(c.words[at]))) && at + 1 < c.words.length) {
        at++;
        while (at < c.words.length && /^-/.test(c.words[at])) at++;
        // A time or a count (`timeout 60s`, `xargs -n 1`) and the place that xargs fills.
        const values = at;
        while (!plain && at < c.words.length && /^(?:-|[\d.]+[smhd]?$|\{\}$)/.test(c.words[at])) at++;
        if (more || at > values) twoWays = true;
        continue;
      }
      break;
    }
    const words = c.words.slice(at);
    if (!words.length) continue;
    const head = baseName(words[0]);

    if (CD_COMMANDS.has(head)) {
      // Skip flags: bash `cd -L/-P/-e/-@`, PowerShell `-Path`/`-LiteralPath`/`-PassThru`.
      const targets = words.slice(1).filter((a) => a === "-" || !a.startsWith("-"));
      // cmd writes `cd /d <folder>`. A wildcard stands for the one folder it matches, else the one that holds it is judged.
      const drive = (!plain || inCmd) && targets[1] !== undefined && /^\/{1,2}d$/i.test(targets[0]);
      const named = (drive ? targets[1] : targets[0]) ?? null;
      const wild = plain || !named || /[$`]/.test(named) ? -1 : named.search(/[*?[]/);
      if ((drive && !inCmd) || wild >= 0) twoWays = true;
      const match = wild < 0 ? null : matchOf(named);
      const target = wild < 0 ? named : named.slice(0, Math.max(named.lastIndexOf("/", wild), named.lastIndexOf("\\", wild)) + 1) || ".";
      const before = dir;
      let next;
      if (target === null) next = home;
      else if (target === "-") next = prevDir;
      else next = match ?? resolveDir(target);
      const ok = next !== null && (next === home || exists(next));
      if (head === "pushd" || head === "push-location") stack.push(before);
      if (ok) {
        prevDir = before;
        dir = next;
      } else if (next === null) {
        // A target we cannot expand: we no longer know where later commands run.
        dir = null;
      } else if (c.sep === "&&") {
        // `cd missing && git ...`: the chain stops, git never runs.
        skipChain = true;
      }
      // `cd missing; git ...` (or a newline): the cd failed and git runs in the old dir.
      continue;
    }
    if (POP_COMMANDS.has(head)) {
      if (stack.length) dir = stack.pop();
      continue;
    }
    if (SHELLS.has(head) || POWERSHELLS.has(head) || (CMDS.has(head) && !plain)) {
      // bash -lc "...", powershell -Command "...", cmd /c "...": parse the inner command too.
      const ps = POWERSHELLS.has(head);
      const given = plain || ps ? GIVEN_RE : SHELLS.has(head) ? /^(?:-(?!norc$)[A-Za-z]*c|--command)$/ : /^\/{1,2}[ck]$/i;
      const at = words.findIndex((w, k) => k > 0 && given.test(w));
      if (!ps && !plain && words.some((w, k) => k > 0 && k !== at && GIVEN_RE.test(w))) twoWays = true;
      const starts = new Set([at + 1]);
      // PowerShell also runs what stands behind its options, but the arguments of a script are no commands: behind -File, and
      // for PowerShell 7 behind a script as the first word. Bash and PowerShell read a backtick differently.
      if (ps && !command.includes("`")) {
        const { start, file } = powershellStart(words.slice(1));
        if (start >= 0 && !file && !(head.startsWith("pwsh") && /\.ps1$/i.test(words[start + 1] ?? ""))) starts.add(start + 1);
      }
      for (const i of starts) {
        if (i > 0 && words[i] !== undefined && depth < 3 && dir !== null) {
          found.push(...findGitInvocations(words.slice(i).join(" "), { cwd: dir, env, home, win, exists, readDir, depth: depth + 1, plain, inCmd: CMDS.has(head) }));
        }
      }
      continue;
    }
    if (!isGit(words[0])) continue;

    // git [global options] <sub> [args]
    let gdir = dir;
    if (workTreeEnv) gdir = resolveDir(workTreeEnv);
    else if (gitDirEnv) {
      const gd = resolveDir(gitDirEnv);
      gdir = gd === null ? null : fl.p.dirname(gd);
    }
    const args = words.slice(1);
    let k = 0;
    let workTree = null;
    let gitDir = null;
    for (; k < args.length; k++) {
      const a = args[k];
      if (a === "-C") {
        const t = args[++k];
        if (t === undefined) break;
        const ex = expandWord(t, env, home);
        gdir = gdir === null || ex === null ? null : fl.resolve(gdir, ex);
        continue;
      }
      const wt = /^--work-tree(?:=(.*))?$/.exec(a);
      if (wt) {
        workTree = wt[1] ?? args[++k];
        continue;
      }
      const gd = /^--git-dir(?:=(.*))?$/.exec(a);
      if (gd) {
        gitDir = gd[1] ?? args[++k];
        continue;
      }
      if (GLOBAL_WITH_VALUE.has(a)) {
        k++;
        continue;
      }
      if (a.startsWith("-")) continue;
      break;
    }
    if (workTree !== null) {
      const ex = expandWord(workTree, env, home);
      gdir = gdir === null || ex === null ? null : fl.resolve(gdir, ex);
    } else if (gitDir !== null) {
      const ex = expandWord(gitDir, env, home);
      gdir = gdir === null || ex === null ? null : fl.p.dirname(fl.resolve(gdir, ex));
    }
    const sub = args[k] ?? null;
    found.push({ dir: gdir, sub, args: args.slice(k + 1), raw: words.join(" ") });
  }
  if (twoWays) {
    const key = (f) => JSON.stringify([f.raw, f.dir]);
    const known = new Set(found.map(key));
    found.push(...findGitInvocations(command, { cwd, env, home, win, exists, readDir, depth, inCmd, plain: true }).filter((f) => !known.has(key(f))));
  }
  return found;
}

/** Is this git invocation one the guard denies in a protected checkout? */
export function isMutating(sub, args) {
  if (!sub) return false;
  const s = sub.toLowerCase();
  if (DENIED.has(s)) return true;
  // Help is asked for right behind the subcommand or its action; further on `-h` may belong to a message or another program.
  if (Object.hasOwn(CHANGES, s)) return !args.slice(0, args[0] === "--" ? 0 : 2).some((a) => a === "-h" || a === "--help") && CHANGES[s](withoutRedirects(args));
  if (s === "tag") {
    if (args.length === 0) return false;
    if (!TAG_LIST_MODES.has(args[0].split("=")[0])) return true;
    const separator = args.indexOf("--");
    const options = separator < 0 ? args : args.slice(0, separator);
    return options.some((arg) => {
      if (!arg.startsWith("-")) return false;
      const flag = arg.split("=")[0];
      return !TAG_LIST_MODES.has(flag) && !TAG_LIST_OPTIONS.has(flag) && !/^-n\d*$/.test(arg);
    });
  }
  if (s === "branch") {
    if (args.some((a) => BRANCH_MUTATING_FLAGS.has(a.split("=")[0]))) return true;
    if (args.some((a) => BRANCH_LIST_FLAGS.has(a.split("=")[0]))) return false;
    return args.some((a) => !a.startsWith("-"));
  }
  return false;
}

// ---------------------------------------------------------------------------
// The protected set
// ---------------------------------------------------------------------------

let yamlMod;
/** The `yaml` package, from the lessons package beside this plugin; null when absent. */
export function yamlLib() {
  if (yamlMod !== undefined) return yamlMod;
  try {
    const req = createRequire(new URL("../../../packages/lessons/package.json", import.meta.url));
    yamlMod = req("yaml");
  } catch {
    yamlMod = null;
  }
  return yamlMod;
}

/** Every repo entry in <home>/profiles/*.yaml: [{ file, repo }]. Unreadable files are skipped (noted on stderr). */
function profileEntries(home, { win, readDir, readFile, parseYaml }) {
  const fl = pathFlavor(win);
  const dir = fl.p.join(fl.toNative(home), "profiles");
  let files = [];
  try {
    files = readDir(dir).filter((f) => /\.ya?ml$/i.test(f)).map((f) => ({ file: fl.p.join(dir, f), label: f }));
  } catch {
    files = []; // no profiles folder yet
  }
  const projects = fl.p.join(fl.toNative(home), "content", "projects");
  try {
    for (const name of readDir(projects)) {
      if (typeof name !== "string" || name.startsWith(".") || name.startsWith("_")) continue;
      files.push({ file: fl.p.join(projects, name, "project.yaml"), label: `../content/projects/${name}/project.yaml` });
    }
  } catch {
    // A workspace without project content can still use legacy profiles.
  }
  const yaml = parseYaml || !files.length ? null : yamlLib();
  // Parsed as every reader of these files does.
  const parse = files.length ? (parseYaml ?? (yaml && ((text) => yaml.parse(text, { logLevel: "error" })))) : null;
  // The kind of error and its line.
  const why = (e) => `${e.code ?? e.name ?? "unreadable"}${e.linePos?.[0]?.line ? `, line ${e.linePos[0].line}` : ""}`;
  const out = [];
  let machine;
  if (parse) {
    try {
      machine = parse(readFile(fl.p.join(fl.toNative(home), ".dodd", "machine.yaml")));
    } catch (e) {
      if (e.code !== "ENOENT") process.stderr.write(`dodd git-guard: skipped .dodd/machine.yaml (${why(e)})\n`);
    }
  }
  for (const { file, label } of files) {
    if (!parse) break;
    let doc;
    try {
      doc = parse(readFile(file));
    } catch (e) {
      if (e.code !== "ENOENT") process.stderr.write(`dodd git-guard: skipped ${file} (${why(e)})\n`);
      continue;
    }
    for (const repo of canonicalRepos(doc, machine) ?? profileRepos(doc)) out.push({ file: label, repo });
  }
  return out;
}

/**
 * A canonical manifest's repositories (version 1, `key`, `repos[].{id, remote, packs}`) joined with the
 * private machine registry (`projects.<KEY>.repos.<id>.base`, `packs.worktrees`): one legacy-shaped entry per
 * repository, so a clone bound only in .dodd/machine.yaml is still protected.
 */
function canonicalRepos(doc, machine) {
  if (!doc || typeof doc !== "object" || Array.isArray(doc) || doc.version !== 1 || typeof doc.key !== "string" || !Array.isArray(doc.repos)) return null;
  const bound = machine?.projects?.[doc.key]?.repos;
  return doc.repos.filter((r) => r && typeof r === "object").map((r) => {
    const local = bound && typeof bound === "object" ? bound[r.id] : undefined;
    const portable = r.packs?.worktrees && typeof r.packs.worktrees === "object" ? r.packs.worktrees : {};
    const priv = local?.packs?.worktrees && typeof local.packs.worktrees === "object" ? local.packs.worktrees : {};
    const merge = (key) => [...(Array.isArray(portable[key]) ? portable[key] : []), ...(Array.isArray(priv[key]) ? priv[key] : [])];
    return { ...portable, ...priv, remote: r.remote, base: local?.base, protected: merge("protected"), protectedBranches: merge("protectedBranches") };
  });
}

/** Repo entries in one profile file, whatever its shape: { repos: [...] }, a list, one repo, or a map of repos. */
function profileRepos(doc) {
  if (!doc || typeof doc !== "object") return [];
  if (Array.isArray(doc)) return doc.filter((r) => r && typeof r === "object");
  if (Array.isArray(doc.repos)) return doc.repos.filter((r) => r && typeof r === "object");
  if (doc.repos && typeof doc.repos === "object") return Object.values(doc.repos).filter((r) => r && typeof r === "object");
  if ("base" in doc || "protected" in doc) return [doc];
  return Object.values(doc).filter((r) => r && typeof r === "object" && ("base" in r || "protected" in r));
}

/**
 * Protected checkouts: [{ path, kind: "protected" | "base", source }].
 * `home` is the workspace (DODD_HOME); null when unknown (then only DODD_PROTECTED_PATHS apply).
 */
export function protectedCheckouts({ home, env = process.env, win = process.platform === "win32", readDir = (d) => fs.readdirSync(d), readFile = (f) => fs.readFileSync(f, "utf8"), parseYaml } = {}) {
  const fl = pathFlavor(win);
  const out = [];
  const add = (p, kind, source) => {
    if (!p || typeof p !== "string") return;
    const abs = home ? fl.resolve(home, p) : fl.p.isAbsolute(fl.toNative(p)) ? fl.toNative(p) : null;
    if (abs) out.push({ path: abs, kind, source });
  };
  if (home) {
    add(fl.p.join(fl.toNative(home), "..", "dodd-core"), "protected", "built-in (prod core)");
    // Prod packs: each folder in <org>/packages (a release-tag checkout, or in the versions layout
    // a junction into versions/). Listed one by one: a checkout with its own .git below a protected
    // root counts as nested and is allowed, so protecting packages/ as a whole would protect none.
    const packagesDir = fl.p.join(fl.toNative(home), "..", "packages");
    let packs = [];
    try { packs = readDir(packagesDir); } catch { /* no packages folder */ }
    for (const name of packs) add(fl.p.join(packagesDir, name), "protected", "built-in (prod pack)");
    // The versions layout: every installed release folder and bare store (ops/scripts/lib/versions.mjs).
    add(fl.p.join(fl.toNative(home), "..", "versions"), "protected", "built-in (prod release folders)");
    for (const { file: f, repo: r } of profileEntries(home, { win, readDir, readFile, parseYaml })) {
      const prot = Array.isArray(r.protected) ? r.protected : r.protected ? [r.protected] : [];
      for (const p of prot) add(p, "protected", `profiles/${f}`);
      if (r.base && r.landing !== "ff-main") add(r.base, "base", `profiles/${f}`);
    }
  }
  for (const p of String(env.DODD_PROTECTED_PATHS ?? "").split(";").map((s) => s.trim()).filter(Boolean)) {
    add(p, "protected", "DODD_PROTECTED_PATHS");
  }
  // The workspace is never protected, whatever a profile says.
  return home ? out.filter((e) => fl.key(e.path) !== fl.key(home)) : out;
}

/** Resolve junctions, symlinks and 8.3 short names when the path exists; else the path as is. */
function realish(p, realpath) {
  try {
    return realpath(p);
  } catch {
    return p;
  }
}

/**
 * The protected checkout `dir` is in, or null. A checkout nested inside a protected one
 * (a `.git` file or folder strictly below the protected root, e.g. a linked worktree under
 * `<base>/.claude/worktrees/`) is a different checkout and is not protected.
 */
export function protectedMatch(dir, entries, { win = process.platform === "win32", exists = fs.existsSync, realpath = fs.realpathSync.native } = {}) {
  const fl = pathFlavor(win);
  const d = realish(dir, realpath);
  for (const e of entries) {
    const root = realish(e.path, realpath);
    if (!fl.inside(d, root)) continue;
    let cur = fl.p.resolve(fl.toNative(d));
    let nested = false;
    while (fl.key(cur) !== fl.key(root)) {
      if (exists(fl.p.join(cur, ".git"))) {
        nested = true;
        break;
      }
      const up = fl.p.dirname(cur);
      if (up === cur) break;
      cur = up;
    }
    if (!nested) return e;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Protected branches: pushes nobody makes by hand, from any checkout
// ---------------------------------------------------------------------------

/**
 * Branches no `git push` may update, whatever checkout it runs from:
 * [{ repo: "owner/name" (lower case), branch, source }]. Built in: main of
 * dodd-zone/dodd, which takes only release merges (stage -> main through the PR
 * release.mjs --prepare opens; release.mjs --finish pushes only the tag and stage).
 * Also a profile repo's `protectedBranches: [main]` (with its `remote`), and
 * DODD_PROTECTED_BRANCHES ("owner/name:branch;owner/name:branch").
 */
export function protectedBranches({ home, env = process.env, win = process.platform === "win32", readDir = (d) => fs.readdirSync(d), readFile = (f) => fs.readFileSync(f, "utf8"), parseYaml } = {}) {
  const out = [{ repo: "dodd-zone/dodd", branch: "main", source: "built-in (the core's stage flow)" }];
  if (home) {
    for (const { file, repo: r } of profileEntries(home, { win, readDir, readFile, parseYaml })) {
      const list = Array.isArray(r.protectedBranches) ? r.protectedBranches : r.protectedBranches ? [r.protectedBranches] : [];
      if (!r.remote || typeof r.remote !== "string") continue;
      const repo = pushRepos(r.remote)[0] ?? r.remote.toLowerCase(); // owner/name or a GitHub URL
      for (const b of list) if (typeof b === "string" && b) out.push({ repo, branch: b, source: `profiles/${file}` });
    }
  }
  for (const item of String(env.DODD_PROTECTED_BRANCHES ?? "").split(";").map((s) => s.trim()).filter(Boolean)) {
    const m = /^([^:\s]+\/[^:\s]+):(\S+)$/.exec(item);
    if (m) out.push({ repo: m[1].toLowerCase(), branch: m[2], source: "DODD_PROTECTED_BRANCHES" });
  }
  return out;
}

/** owner/name from a GitHub remote URL (https, ssh, scp-like with a host alias), lower case; null otherwise. */
export function repoOfUrl(url) {
  return repoFromRemoteUrl(url)?.toLowerCase() ?? null;
}

/**
 * The owner/name an address on GitHub ends in, lower case, whatever stands before it and however
 * long it is; null for a local path and for another host. An ssh host alias counts when it names
 * GitHub (github-work, github.com-work, mygithub.com), unless plain folders stand before the repo: GitHub
 * has none, so that is another machine. GitHub's host counts anywhere before the repo, as a whole name.
 */
function repoAtEnd(url) {
  const at = remoteParts(trimRepoEnding(String(url ?? "").trim().toLowerCase()));
  if (!at || at.scheme === "file") return null;
  const { host } = at;
  const isGitHub = (name) => `.${name}`.replace(/\.$/, "").endsWith(".github.com");
  const parts = at.path.split("/").filter(Boolean);
  const machine = parts.length > 2 && parts.every((part) => /^\w[\w.-]*$/.test(part));
  const alias = at.scheme.includes("ssh") && !machine && (/github\.com(?:[-_]|$)/.test(host) || (host.includes("github") && !host.includes(".")));
  const names = `${host}/${at.port}/${at.path}`.split(/[^\w.\\-]+/).filter(Boolean); // A path with "\" is one name.
  if (!alias && !names.slice(0, -2).some(isGitHub)) return null;
  return names.slice(-2).join("/");
}

/**
 * The repos a push to `url` may reach: the one it reads as and the one it ends in. Only the guard
 * uses the second: it compares it with the protected repos, where a wrong guess costs a refusal or
 * a question and not a push.
 */
export function pushRepos(url) {
  return [repoOfUrl(url), repoAtEnd(url)].filter(Boolean);
}

/** The repo of a checkout for the guard's questions, from its origin's address; null for a local folder and another host. */
export function repoOfOrigin(address) {
  return /^[a-z]:[\\/]/i.test(address) ? null : (pushRepos(address)[0] ?? null);
}

/** `git push` options that take a separate value. */
const PUSH_WITH_VALUE = new Set(["--repo", "-o", "--push-option", "--receive-pack", "--exec"]);

/**
 * Where a `git push <args>` goes: { remote, branches, all }. remote is the first
 * positional (null: the default); branches are the destination branch names
 * (refs/heads/ stripped; tags and other refs left out); all is true for --all,
 * --branches and --mirror. HEAD, @ and no refspec at all mean the current branch
 * (`current`, from the caller; null when unknown). A delete (`:main`, `--delete main`) counts.
 */
export function pushTargets(args, { current = null } = {}) {
  let remote = null;
  const specs = [];
  let all = false;
  let del = false;
  let tagsOnly = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--") continue;
    if (a.startsWith("-")) {
      const name = a.split("=")[0];
      if (name === "--all" || name === "--branches" || name === "--mirror") all = true;
      else if (name === "--delete" || name === "-d") del = true;
      else if (name === "--tags") tagsOnly = true;
      else if (name === "--repo" && a.includes("=")) remote = a.slice(7);
      else if (PUSH_WITH_VALUE.has(name) && !a.includes("=")) {
        if (name === "--repo") remote = args[i + 1] ?? null;
        i++;
      }
      continue;
    }
    if (remote === null) remote = a;
    else specs.push(a);
  }
  const branches = [];
  const norm = (ref) => {
    if (ref === "HEAD" || ref === "@") return current;
    if (ref.startsWith("refs/heads/")) return ref.slice(11);
    if (ref.startsWith("refs/")) return null; // tags, notes, other namespaces
    return ref;
  };
  for (const raw of specs) {
    const spec = raw.replace(/^\+/, "");
    const i = spec.indexOf(":");
    let dst;
    if (i < 0) dst = norm(spec);
    else dst = norm(spec.slice(i + 1) || spec.slice(0, i));
    if (dst) branches.push(dst);
  }
  if (!specs.length && !all && !tagsOnly && !del && current) branches.push(current);
  return { remote, branches, all };
}

/** git config/plumbing reads for the push and branch checks, in `dir`: stdout trimmed, or null. */
function gitQueryReal(dir, args, timeout = 3000) {
  const r = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8", timeout, windowsHide: true });
  return r.status === 0 ? r.stdout.trim() : null;
}

/**
 * The protected branch a `git push` invocation would update, or null.
 * gitQuery(dir, args) reads git (injectable for the selftest).
 */
export function protectedPush(inv, branchesList, gitQuery = gitQueryReal) {
  if (String(inv.sub ?? "").toLowerCase() !== "push" || inv.dir === null) return null;
  const current = gitQuery(inv.dir, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
  const t = pushTargets(inv.args, { current });
  let remote = t.remote;
  let dests = t.branches;
  if (remote === null) {
    // `git push` / `git push --all`: the branch's push remote (`@{push}` is "<remote>/<branch>").
    const up = gitQuery(inv.dir, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{push}"]);
    const slash = up ? up.indexOf("/") : -1;
    remote = slash > 0 ? up.slice(0, slash) : "origin";
    if (slash > 0 && !t.all && dests.length === 1 && dests[0] === current) dests = [up.slice(slash + 1)];
  }
  const looksLikeUrl = /[:/\\]/.test(remote);
  const url = looksLikeUrl ? remote : gitQuery(inv.dir, ["remote", "get-url", "--push", remote]);
  const repos = pushRepos(url);
  for (const pb of branchesList) {
    if (!repos.includes(pb.repo)) continue;
    if (t.all || dests.includes(pb.branch)) return { ...pb, remote, url };
  }
  return null;
}

export function protectedPushReason(inv, hit) {
  return [
    `Dodd git guard: \`git push\` would update \`${hit.branch}\` of ${hit.repo} (remote ${hit.remote}; from ${hit.source}).`,
    `\`${hit.branch}\` takes only release merges: every change is a branch from the repo's base (origin/stage for the core) and a PR into stage (\`wt land\`),`,
    "and a release reaches main only through the reviewed PR stage -> main that `node ops/scripts/release.mjs <version> --prepare` opens,",
    "merged with a merge commit, then `node ops/scripts/release.mjs <version> --finish` (it pushes only the tag and stage).",
    "Pushing other branches is allowed; pushing a release tag (v1.2.3) is not, see the tag rule. docs/shipping.md, \"Releasing\".",
  ].join(" ");
}

// ---------------------------------------------------------------------------
// Release tags (S-15): only release.mjs --finish pushes a v<X.Y.Z> tag
// ---------------------------------------------------------------------------

/** Repos whose v<X.Y.Z> tags are releases an install will offer and run. */
export const RELEASE_TAG_REPOS = ["dodd-zone/dodd"];

const RELEASE_TAG = /^v\d+\.\d+\.\d+$/;

/**
 * The release tags a `git push <args>` would send: { remote, tags, all }. tags are
 * the v<X.Y.Z> names given as `v1.2.3`, `refs/tags/v1.2.3`, `<src>:refs/tags/v1.2.3`
 * or `tag v1.2.3`; all is true for --tags, --follow-tags and --mirror (every tag, or
 * those reachable from what is pushed). Deleting a tag is not a push of one.
 */
export function pushReleaseTags(args) {
  let remote = null;
  const specs = [];
  let all = false;
  let del = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--") continue;
    if (a.startsWith("-")) {
      const name = a.split("=")[0];
      if (name === "--tags" || name === "--follow-tags" || name === "--mirror") all = true;
      else if (name === "--delete" || name === "-d") del = true;
      else if (name === "--repo" && a.includes("=")) remote = a.slice(7);
      else if (PUSH_WITH_VALUE.has(name) && !a.includes("=")) {
        if (name === "--repo") remote = args[i + 1] ?? null;
        i++;
      }
      continue;
    }
    if (remote === null) remote = a;
    else specs.push(a);
  }
  const tags = [];
  if (!del) {
    for (let i = 0; i < specs.length; i++) {
      let spec = specs[i].replace(/^\+/, "");
      if (spec === "tag" && specs[i + 1]) spec = specs[++i];
      const c = spec.indexOf(":");
      const dst = (c < 0 ? spec : spec.slice(c + 1) || spec.slice(0, c)).replace(/^refs\/tags\//, "");
      if (RELEASE_TAG.test(dst)) tags.push(dst);
    }
  }
  return { remote, tags, all: all && !del };
}

/**
 * The release-tag push a `git push` invocation makes to a repo in tagRepos, or null.
 * It is stricter than "the tag is on main": the one legitimate push of a release
 * tag is release.mjs --finish, which runs git itself and is not seen here.
 */
export function releaseTagPush(inv, tagRepos = RELEASE_TAG_REPOS, gitQuery = gitQueryReal) {
  if (String(inv.sub ?? "").toLowerCase() !== "push" || inv.dir === null) return null;
  const t = pushReleaseTags(inv.args);
  if (!t.all && !t.tags.length) return null;
  let remote = t.remote;
  if (remote === null) {
    const up = gitQuery(inv.dir, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{push}"]);
    const slash = up ? up.indexOf("/") : -1;
    remote = slash > 0 ? up.slice(0, slash) : "origin";
  }
  const url = /[:/\\]/.test(remote) ? remote : gitQuery(inv.dir, ["remote", "get-url", "--push", remote]);
  const repo = pushRepos(url).find((r) => tagRepos.includes(r));
  if (!repo) return null;
  return { repo, remote, url, tags: t.tags, all: t.all };
}

export function releaseTagPushReason(hit) {
  return [
    `Dodd git guard: \`git push\` would send ${hit.all ? "tags (--tags, --follow-tags or --mirror)" : hit.tags.join(", ")} to ${hit.repo} (remote ${hit.remote}).`,
    "A v<X.Y.Z> tag there is a release: the release check offers it and \"Update now\" installs it, so it must point at the reviewed merge on main.",
    "Only `node ops/scripts/release.mjs <version> --finish` pushes one, after the stage -> main PR is merged. Never push a release tag by hand;",
    "for a test, tag locally or use a name that is not v<X.Y.Z>. This rule is stricter than \"the tag is on main\" on purpose.",
    "docs/shipping.md, \"Releasing\".",
  ].join(" ");
}

// ---------------------------------------------------------------------------
// The decision
// ---------------------------------------------------------------------------

export function denyReason(inv, entry) {
  const base = entry.kind === "base";
  const what = base ? "a base clone (it stays clean on its default branch)" : "a protected checkout (nobody changes it by hand; prod checkouts take only releases)";
  const clone = base ? entry.path : "<the repo's base clone, e.g. the dev clone>";
  return [
    `Dodd git guard: \`git ${inv.sub}\` would run in ${what}: ${entry.path} (from ${entry.source}).`,
    "Make code changes in a worktree instead:",
    "`wt create <repo> <slug>` when the Dodd wt tool is installed (it branches from the profile's baseRef); otherwise",
    `\`git -C ${clone} fetch origin\`, then \`git -C ${clone} worktree add <worktree-root>/<repo>/<slug> -b feat/<slug> <baseRef>\``,
    "(<baseRef> is the profile's: origin/stage for the core, origin/main for most repos),",
    "then run every git command as `git -C <absolute worktree path> ...` (a failed `cd` leaves you where you were).",
    "Read-only git (status, log, diff, show, fetch, worktree, branch listing) is allowed here.",
    base
      ? "This base clone may also `switch main`/`master`, `switch --detach <ref>` and `pull --ff-only`. Core releases go through `node ops/scripts/release.mjs <version> --prepare`, then `--finish` (docs/shipping.md), not hand commits on main."
      : "",
  ].filter(Boolean).join(" ");
}

// ---------------------------------------------------------------------------
// Finished branches: what may be deleted in a base clone
// ---------------------------------------------------------------------------

const deletesBranch = (inv) => String(inv.sub ?? "").toLowerCase() === "branch" && inv.args.some((a) => /^(?:-[a-z]*d|--del)/i.test(a));
/** Branches nobody deletes in a base clone, beside the default branch. */
const KEPT_BRANCHES = ["main", "master", "stage"];
/** All Git calls of one check together; the hook has 10 seconds for everything. */
const BRANCH_CHECK_MS = 3000;

/**
 * The names in a call that does nothing but delete branches: `[cd <folder> &&] git [-C <folder>] branch -d <name> ...`;
 * null for any other call. `full`: one of the folders has to be a full path, because the hook doesn't know the folder
 * that the command runs in.
 */
function namesToDelete(command, { full, win }) {
  const text = command.trim();
  let known = !full;
  if (/[\r\n]/.test(text)) return null;
  const words = text.match(/(?:"[^"]*"|'[^']*'|\S)+/g) ?? [];
  // A folder is read as it stands: no variable, no `..` (behind a link the shell and Git go up from different places).
  const folder = (word = "") => {
    const place = /^(["'])(?!~)([^"'$`]+)\1$/.exec(word)?.[2] ?? (/^(?!~[^\\/])[\p{L}\p{N}_.:\\/+@~-]+$/u.test(word) ? word : "-");
    known ||= (win ? /^["']?(?:[a-z]:[\\/]|\/[a-z]\/|~)/i : /^["']?[/~]/).test(word);
    return !place.startsWith("-") && !/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(place);
  };
  if (words[0] === "cd") {
    if (!folder(words[1]) || words[2] !== "&&") return null;
    words.splice(0, 3);
  }
  if (!/^git(?:\.exe)?$/.test(words.shift() ?? "")) return null;
  if (words[0] === "-C") {
    if (!folder(words[1])) return null;
    words.splice(0, 2);
  }
  if (words.shift() !== "branch") return null;
  const names = words.filter((w) => !/^(?:-d|-D|--delete)$/.test(w));
  if (!known || !names.length || names.some((w) => /^-|[;&|<>()]/.test(w))) return null;
  return names.map((w) => /^(["'])(.*)\1$/.exec(w)?.[2] ?? w);
}

/**
 * The branches that a worktree of this repository has checked out, or that a rebase or bisect there comes back to.
 * Throws when that can't be said: a record without a readable HEAD, or old hand-made grafts, which change what is merged.
 */
function branchesInUse(common, { readDir = (d) => fs.readdirSync(d), readFile = (f) => fs.readFileSync(f, "utf8") }) {
  const orNone = (read, none) => {
    try {
      return read();
    } catch (e) {
      if (e.code === "ENOENT" || e.code === "ENOTDIR") return none;
      throw e;
    }
  };
  const worktrees = path.join(common, "worktrees");
  if (orNone(() => readFile(path.join(common, "info", "grafts")), "").trim()) throw new Error("grafts");
  const places = [common, ...orNone(() => readDir(worktrees), []).map((name) => path.join(worktrees, name))];
  const headOf = (place) => {
    const head = readFile(path.join(place, "HEAD")).trim();
    if (!/^(?:ref: \S+|[0-9a-f]{40}(?:[0-9a-f]{24})?)$/.test(head)) throw new Error("no HEAD");
    return head;
  };
  return places.flatMap((place) => [headOf(place), ...["rebase-merge/head-name", "rebase-merge/update-refs", "rebase-apply/head-name", "BISECT_START"]
    .flatMap((file) => orNone(() => readFile(path.join(place, file)), "").split(/\r?\n/))]
    .map((line) => line.trim().replace(/^ref:\s*/, "").replace(/^refs\/heads\//, ""))).filter(Boolean);
}

/**
 * Why this deletion in a base clone is refused, or null when the work of every branch in it is proven to be in the
 * default branch: its commit is an ancestor of origin/<default>, as this clone knows it. What can't be read or asked
 * is a refusal. Between this answer and the deletion a branch can still move; a hook can't hold it.
 */
function branchRefusal(command, dir, opts) {
  const names = namesToDelete(command, { full: opts.folderKnown === false, win: opts.win ?? process.platform === "win32" });
  if (!names) return "Dodd git guard: in a base clone a branch is deleted only in a call of its own. Run `git -C <folder> branch -d <branch> ...` alone, with the full folder and each name written out and no other option.";
  const stays = (name, why) => `Dodd git guard: branch \`${name}\` in ${dir} stays, so nothing in this call is deleted: ${why}`;
  const unread = names.find((n) => !/^\w[\w./+=#@-]*$/.test(n));
  if (unread !== undefined) return stays(unread, "this name can't be read as it stands. Write each name out; one with a comma or a letter like \"ü\" only the user can delete.");
  const until = Date.now() + BRANCH_CHECK_MS;
  const git = (...args) => {
    const left = until - Date.now();
    const out = left > 0 ? (opts.gitQuery ?? gitQueryReal)(dir, ["--no-replace-objects", ...args], left) : null;
    if (out === null) throw new Error("no answer");
    return out;
  };
  const same = (a, b) => a.toLowerCase() === b.toLowerCase(); // On Windows and macOS a branch answers to its name in any case.
  try {
    const refs = git("for-each-ref", "--format=%(refname) %(symref) %(worktreepath)", "refs/heads", "refs/remotes/origin/HEAD").split(/\r?\n/).map((line) => line.split(" "));
    const target = refs.find(([ref]) => ref === "refs/remotes/origin/HEAD")?.[1] ?? "";
    const into = /^refs\/remotes\/origin\/(.+)$/.exec(target)?.[1];
    if (!into) return stays(names[0], "this clone doesn't know the default branch of origin. Run `git remote set-head origin --auto` there, then try again.");
    const kept = names.find((n) => [into, ...KEPT_BRANCHES].some((k) => same(k, n)));
    if (kept) return stays(kept, "this branch is never deleted here. Leave it out.");
    const heads = refs.filter(([ref]) => ref.startsWith("refs/heads/")).map(([ref, , ...at]) => ({ name: ref.slice(11), at: at.join(" ") }));
    const unknown = names.find((n) => heads.filter((h) => same(h.name, n)).map((h) => h.name).join() !== n);
    if (unknown) return stays(unknown, "there isn't exactly one local branch with this name, capital letters included. `git branch --list` shows them.");
    const used = [...heads.filter((h) => h.at).map((h) => h.name), ...branchesInUse(git("rev-parse", "--path-format=absolute", "--git-common-dir"), opts)];
    const busy = names.find((n) => used.some((u) => same(u, n)));
    if (busy) return stays(busy, "a worktree has it checked out, or a rebase or bisect there needs it. Finish that first (`git worktree list` shows where; `git worktree prune` forgets a folder that is gone).");
    const merged = new Set(git("for-each-ref", `--merged=${target}`, "--format=%(refname)", "refs/heads").split(/\r?\n/));
    const open = names.find((n) => !merged.has(`refs/heads/${n}`));
    if (open) return stays(open, `its work isn't proven to be in origin/${into} (a squash or rebase merge is no proof). Run \`git fetch origin\` and try again; if it still stays, leave it to the user.`);
    return null;
  } catch {
    return stays(names[0], "Git didn't say in time, or not without an error, whether its work is merged. Check the clone with `git status` and `git worktree list`, then try again.");
  }
}

/** What changes a repository, in the text of a command that is too long to be read step by step. */
const CHANGES_RE = /\bgit(?:\.exe)?\b[^\n]{0,300}?\b(?:push|commit|merge|rebase|reset|checkout|switch|restore|clean|stash|pull|cherry-pick|revert|am|apply|branch|tag|worktree|rm|mv|add|update-ref|config|remote|submodule|filter-branch|gc|read-tree|update-index|symbolic-ref|fast-import|bisect|quiltimport|citool|mergetool)\b|\bgh(?:\.exe)?\b[^\n]{0,300}?\b(?:create|edit|comment|merge|review|api|upload|delete|close|reopen|ready)\b|api\.github\.com/i;
/** Is a command too long for the git guard, without the texts it only saves? Every check of this file then goes by its text (decide). */
const tooLong = (command) => typeof command === "string" && readable(command).long;

/**
 * Decide one PreToolUse call. Returns { decision: "deny", reason } or null (allow).
 * opts: { env, home, win, exists, realpath, readDir, readFile, parseYaml, homeDir, folderKnown (false: the command may
 * run in another folder than input.cwd) }.
 */
export function decide(input, opts = {}) {
  const tool = input?.tool_name;
  if (tool !== "Bash" && tool !== "PowerShell") return null;
  const whole = input?.tool_input?.command;
  if (typeof whole !== "string") return null;
  for (const text of quotesRead(tool, whole)) {
    const verdict = decideText(input, text, opts);
    if (verdict) return verdict;
  }
  return null;
}

/** decide() for one reading of the command. */
function decideText(input, whole, opts) {
  const { text: command, long } = readable(whole);
  if (long) {
    return !CHANGES_RE.test(command.replace(/[\\`]\r?\n/g, " ")) ? null : {
      decision: "deny",
      reason: "Dodd git guard: this command is too long to be checked in time, and it names git or gh with something that changes a repository. Write long texts with a file tool and run that command by itself.",
    };
  }
  if (!/git/i.test(command)) return null;
  const env = opts.env ?? process.env;
  const win = opts.win ?? process.platform === "win32";
  const exists = opts.exists ?? fs.existsSync;
  const cwd = input.cwd || process.cwd();
  const invs = findGitInvocations(command, { cwd, env, home: opts.homeDir ?? os.homedir(), win, exists, readDir: opts.readDir });
  // A push to a protected branch (main of dodd-zone/dodd) is denied from any checkout,
  // worktrees included, so this runs before the protected-checkout set is consulted.
  const pushes = invs.filter((i) => i.dir !== null && String(i.sub ?? "").toLowerCase() === "push");
  if (pushes.length) {
    const pbs = protectedBranches({ home: opts.home ?? null, env, win, readDir: opts.readDir, readFile: opts.readFile, parseYaml: opts.parseYaml });
    for (const inv of pushes) {
      const hit = protectedPush(inv, pbs, opts.gitQuery);
      if (hit) return { decision: "deny", reason: protectedPushReason(inv, hit), dir: inv.dir, sub: inv.sub, entry: hit };
      const tagHit = releaseTagPush(inv, RELEASE_TAG_REPOS, opts.gitQuery);
      if (tagHit) return { decision: "deny", reason: releaseTagPushReason(tagHit), dir: inv.dir, sub: inv.sub, entry: tagHit };
    }
  }
  const risky = invs.filter((i) => i.dir !== null && isMutating(i.sub, i.args));
  if (!risky.length) return null;
  const entries = protectedCheckouts({ home: opts.home ?? null, env, win, readDir: opts.readDir, readFile: opts.readFile, parseYaml: opts.parseYaml });
  if (!entries.length) return null;
  const prot = entries.filter((e) => e.kind !== "base");
  const bases = entries.filter((e) => e.kind === "base");
  const mopts = { win, exists, realpath: opts.realpath };
  for (const inv of risky) {
    // A protected path wins over a base clone at the same place.
    const hit = protectedMatch(inv.dir, prot, mopts) ?? (baseAllowed(inv.sub, inv.args) ? null : protectedMatch(inv.dir, bases, mopts));
    if (!hit) continue;
    const refusal = hit.kind === "base" && deletesBranch(inv) ? branchRefusal(whole, inv.dir, opts) : denyReason(inv, hit);
    if (refusal) return { decision: "deny", reason: refusal, dir: inv.dir, sub: inv.sub, entry: hit };
  }
  return null;
}

// ---------------------------------------------------------------------------
// The release hold (decision C-N3): no merge into stage while a release is being prepared
// ---------------------------------------------------------------------------

/** GitHub's API routes that merge, or that move stage or main. */
const API_MERGE_RE = /(?:^|\/)repos\/(?:([^/\s"'`]+)\/([^/\s"'`?]+)|[$`{][^\n/]*)\/(?:pulls\/[^/\s"'`]+\/merge(?:-async)?|merges|git\/refs\/heads\/(?:stage|main|master))(?=$|[\s"'`?/)])/i;
/** A GraphQL query that isn't in the command: from a file, the standard input or a variable. */
const HIDDEN_QUERY_RE = /^query=(?:@|\$|`)/;
const GRAPHQL_MERGE_RE = /\b(?:mergePullRequest|enqueuePullRequest|enablePullRequestAutoMerge|mergeBranch)\b/;
/** A request of another program than gh that changes something. */
export const SENDS_RE = /(?:^|\s)(?:-X|--request|-Method)[ =]*["']?(?:PUT|POST|PATCH|DELETE|\$)|(?:^|\s)(?:-d|--data(?:-\w+)?|--json|-Body|-InFile|-T)(?=$|[\s=@'"{])|\bmethod["']?\s*[:=]\s*["'`]?(?:PUT|POST|PATCH|DELETE)/i;

/** What the words after `gh` say: { plain (the words that are no option), repo, method, sends }. */
function ghWords(words) {
  const r = { plain: [], repo: null, method: null, sends: false, query: "" };
  for (let j = 0; j < words.length; j++) {
    const repo = flagValue(words, j, ["--repo", "-R"]);
    const method = flagValue(words, j, ["--method", "-X"]);
    const field = flagValue(words, j, ["--field", "-F", "--raw-field", "-f", "--input"]);
    if (repo) r.repo = repo.value;
    if (method) r.method = method.value;
    if (field) r.sends = true;
    if (field && (HIDDEN_QUERY_RE.test(field.value ?? "") || /^--input/.test(words[j]))) r.query = field.value;
    const used = (repo ?? method ?? field)?.used;
    if (used) j += used - 1;
    else if (!words[j].startsWith("-")) r.plain.push(words[j]);
  }
  return r;
}

/** The words of an address in one, a substitution in it as `$X`: `repos/$(gh repo view ...)/pulls/5/merge`. */
const addressOf = (words) => words.join(" ").replace(/\$\([^()]*\)|`[^`]*`/g, "$X");

/**
 * The merges in a command, each with the repo it names (`--repo` / `-R`, the API's address, else null: the repo of the
 * directory it runs in): `gh pr merge`, a request to one of GitHub's API routes that merge, and a GraphQL merge, which
 * doesn't say its repo (`any`). Also in the commands inside the command and with its plain variables filled in. [] when
 * there are none, each repo once.
 */
export function prMerges(command) {
  const out = new Map();
  const add = (repo, any = false) => out.set(`${repo} ${any}`, any ? { repo, any } : { repo });
  const api = (at) => add(at[1] && /^[\w.-]+\/[\w.-]+$/.test(`${at[1]}/${at[2]}`) ? normRepo(`${at[1]}/${at[2]}`) : null);
  // One that is too long names no merge: decide has stopped it otherwise.
  if (tooLong(command)) return [];
  const { text } = readable(String(command ?? ""));
  // The plain text first: what it shows is kept when the commands inside it can't be read.
  const texts = new Set([text]);
  let cut = false;
  try {
    const filled = [text, ...more(text)];
    for (const t of filled) texts.add(t);
    for (const t of filled.flatMap((x) => innerCommands(x))) for (const x of [t, ...more(t)]) texts.add(x);
  } catch {
    cut = true;
  }
  function more(t) {
    const list = withVariables(t);
    cut ||= list.cut || innerCommands(t).cut;
    return list;
  }
  if (cut && /\bgh\b|api\.github\.com/i.test(text) && /merge/i.test(text)) add(null, true);
  const set = namesSet(text);
  for (const t of texts) {
    for (const c of splitCommands(tokenize(t))) {
      const words = (c.words ?? []).map((w) => (typeof w === "string" ? w : w?.w)).filter((w) => typeof w === "string");
      for (let i = 0; i + 2 < words.length; i++) {
        const b = baseName(words[i]);
        if (b !== "gh" && b !== "gh.exe") continue;
        const { plain, repo, method, sends, query } = ghWords(words.slice(i + 1));
        if (plain[0] === "pr" && plain[1] === "merge") add(normRepo(repo));
        if (plain[0] !== "api") continue;
        // The address may stand behind any option, so every word that is no field counts; a substitution in it may hold blanks.
        const reads = /^(?:get|head)$/i.test(method ?? (sends ? "POST" : "GET"));
        const at = reads ? null : [...words.slice(i + 2).filter((w) => !/^\w+=/.test(w)), addressOf(words.slice(i + 2))].map((w) => API_MERGE_RE.exec(w)).find(Boolean);
        if (at) api(at);
        if (words.some((w) => GRAPHQL_MERGE_RE.test(w))) add(null, true);
        // A query from elsewhere can't be read; one from a variable that this command sets is read with it filled in.
        const name = /^query=\$\{?(\w+)\}?$/.exec(query)?.[1];
        if (query && plain.includes("graphql") && !(name && set.has(name))) add(null, true);
      }
      const line = words.join(" ");
      if (!/api\.github\.com/i.test(line)) continue;
      const at = API_MERGE_RE.exec(line) ?? API_MERGE_RE.exec(addressOf(words));
      if (at && SENDS_RE.test(line)) api(at);
      if (GRAPHQL_MERGE_RE.test(line)) add(null, true);
    }
  }
  return [...out.values()];
}

/** Does this MCP tool merge a pull request (T3's own, GitHub's, or one with such a name)? */
export const mergesByTool = (tool) => /^mcp__.+__(?:\w*_)?(?:update_ref|merge_(?:pull_request|pr)|(?:pull_request|pr)_merge|(?:pull_request|pr)_auto_merge|enqueue_(?:pull_request|pr)|merge_branch)$/i.test(String(tool ?? ""));
/** The merge that such a call asks for: { repo, number, later }. `later`: it merges more, or at another time. */
function toolMerge(tool, input) {
  const args = input && typeof input === "object" ? input : {};
  const first = (...names) => names.map((n) => args[n]).find((v) => ["string", "number"].includes(typeof v) && String(v).trim());
  const url = /github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/i.exec(String(first("url", "pull_request_url", "pullRequestUrl") ?? ""));
  const name = first("repository", "repo", "repositoryName");
  const repo = url?.[1] ?? (first("owner") && name && !String(name).includes("/") ? `${first("owner")}/${name}` : name);
  const number = String(url?.[2] ?? first("number", "pullNumber", "pull_number", "pullRequestNumber", "prNumber", "pr") ?? "");
  return { repo: normRepo(repo), number: /^[1-9]\d{0,8}$/.test(number) ? number : "", later: Boolean(args.auto || args.stack) || /auto_merge|enqueue|merge_branch|update_ref/i.test(tool) };
}

/** The branch a pull request goes into, asked from GitHub with the `gh` that would merge it, or "" when that fails. */
function pullRequestBase(repo, number) {
  const r = spawnSync("gh", ["pr", "view", number, "--repo", repo, "--json", "baseRefName", "--jq", ".baseRefName"], {
    encoding: "utf8", timeout: 4000, windowsHide: true, stdio: ["ignore", "pipe", "ignore"], env: { ...process.env, GH_PROMPT_DISABLED: "1" },
  });
  return r.status === 0 ? r.stdout.trim() : "";
}

/**
 * `gh pr merge` on a repo with a release hold in force. A merge into stage now adds unreviewed commits to the open
 * release PR, so it is denied; the session that prepares the release is asked instead. A merge into main is the release
 * itself: the user is asked. An MCP tool that merges is never asked about: it is denied, unless the branch is another one.
 * Both questions only for one exact command (exactCommand), because the branch is looked up for that
 * one pull request; any other call with a merge in it is denied. A merge into another branch goes through, but not with
 * --auto (it merges later, when the branch may be another one) or --admin.
 * holdFor(repo) returns the release.hold notice or null; cwdRepo() the owner/name of the directory the hook runs in
 * (for a merge with no --repo); baseOf(repo, number) the branch a pull request goes into, or "".
 */
export function holdDecision(input, { holdFor, cwdRepo = () => null, baseOf = pullRequestBase }) {
  const tool = input?.tool_name;
  // Moving a branch by hand counts for the two that a hold is about, as through GitHub's API.
  if (/update_ref$/i.test(String(tool ?? "")) && !/^(?:refs\/)?(?:heads\/)?(?:stage|main|master)$/i.test(String(input.tool_input?.ref ?? input.tool_input?.branch ?? "stage").trim())) return null;
  const byTool = mergesByTool(tool) ? toolMerge(tool, input.tool_input) : null;
  if (!byTool && tool !== "Bash" && tool !== "PowerShell") return null;
  const merges = byTool ? [byTool] : prMerges(input?.tool_input?.command);
  for (const m of merges.flatMap((x) => (x.any ? [x, ...RELEASE_TAG_REPOS.map((repo) => ({ repo }))] : [x]))) {
    const repo = m.repo ?? cwdRepo();
    if (!repo) continue;
    const hold = holdFor(repo);
    if (!hold) continue;
    const version = hold.data?.version ? ` ${hold.data.version}` : "";
    const why = `Dodd release hold: release${version} of ${repo} is being prepared${hold.session ? ` (session ${String(hold.session).slice(0, 8)})` : ""} since ${String(hold.at).slice(0, 16).replace("T", " ")} UTC`;
    const answer = (decision, reason) => ({ decision, reason, repo, hold: hold.id });
    const again = "`gh pr merge <number> --repo <owner>/<name> --merge` alone in one call";
    if (byTool) {
      const base = m.number && !m.later ? baseOf(repo, m.number) : "";
      if (typeof base === "string" && /^[\w./-]+$/.test(base) && !/^(?:main|master|stage)$/.test(base)) return null;
      return answer("deny", `${why}, and this tool ${base ? `would merge into ${base}` : "doesn't say plainly which one pull request it merges now, and into which branch"}. Run ${again}: that way the user or the release session is asked.`);
    }
    const exact = exactCommand(input.tool_input.command);
    if (exact?.kind !== "merge") return answer("deny", `${why}, and this call doesn't say plainly which pull request it merges, or does more than that. Run ${again}: for a merge into main the user is asked once.`);
    const number = exact.words[2];
    const base = baseOf(exact.options["--repo"], number);
    if (typeof base !== "string" || !/^[\w./-]+$/.test(base)) return answer("deny", `${why}, and the branch that pull request #${number} goes into could not be looked up. Check \`gh pr view ${number} --repo ${exact.options["--repo"]} --json baseRefName\`, then try the same call again.`);
    const into = `merge pull request #${number} of ${repo} into ${base}`;
    if (base === "main" || base === "master") return answer("ask", askText("merge", input, input.cwd, `${into}, which publishes it`));
    if (base === "stage") {
      if (hold.session && hold.session === input.session_id) return answer("ask", askText("merge", input, input.cwd, `${into} while release${version} is being prepared`));
      return answer("deny", `${why}, so nothing goes into stage now. Leave the pull request open and merge it after the notice release.done; if the release needs it, tell the release session.`);
    }
    if (exact.options["--auto"] || exact.options["--admin"]) return answer("deny", `${why}. A merge into ${base} goes through, but without --auto and --admin: run ${again}.`);
    return null;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Outward text: no PR, issue, release or commit message that carries a leak
// ---------------------------------------------------------------------------

/** Repos whose text the outward guard scans: dodd-zone/dodd, plus DODD_OUTWARD_REPOS ("owner/name;..."). */
export function outwardRepos(env = process.env) {
  const extra = String(env.DODD_OUTWARD_REPOS ?? "").split(/[;,\s]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);
  return new Set(["dodd-zone/dodd", ...extra]);
}

/** owner/name, lower case, from a --repo value (owner/name, github.com/owner/name or a URL, which gh reads up to a "?" or "#"); null for none. */
function normRepo(value) {
  if (!value) return null;
  const text = trimRepoEnding(String(value).trim().toLowerCase());
  return repoOfUrl(trimRepoEnding(text.split(/[?#]/, 1)[0])) ?? repoAtEnd(remoteParts(text) ? text : `https://${text}`) ?? text;
}

// gh <group> <action>: the flags that carry text inline and the ones that name a file.
const GH_TEXT = {
  "pr create": { inline: ["--title", "-t", "--body", "-b"], file: ["--body-file", "-F"] },
  "pr edit": { inline: ["--title", "-t", "--body", "-b"], file: ["--body-file", "-F"] },
  "pr comment": { inline: ["--body", "-b"], file: ["--body-file", "-F"] },
  "pr review": { inline: ["--body", "-b"], file: ["--body-file", "-F"] },
  "pr merge": { inline: ["--subject", "-t", "--body", "-b"], file: ["--body-file", "-F"] },
  "issue create": { inline: ["--title", "-t", "--body", "-b"], file: ["--body-file", "-F"] },
  "issue edit": { inline: ["--title", "-t", "--body", "-b"], file: ["--body-file", "-F"] },
  "issue comment": { inline: ["--body", "-b"], file: ["--body-file", "-F"] },
  "release create": { inline: ["--title", "-t", "--notes", "-n"], file: ["--notes-file", "-F"] },
  "release edit": { inline: ["--title", "-t", "--notes", "-n"], file: ["--notes-file", "-F"] },
};

/** The value of a flag at words[j]: `--x v`, `--x=v` or `-xv`; null when words[j] is not that flag. */
function flagValue(words, j, names) {
  const a = words[j];
  for (const n of names) {
    if (a === n) return { value: words[j + 1] ?? null, used: 2 };
    if (n.startsWith("--") && a.startsWith(n + "=")) return { value: a.slice(n.length + 1), used: 1 };
    if (!n.startsWith("--") && n.length === 2 && a.startsWith(n) && a.length > 2 && !a.startsWith("--")) return { value: a.slice(2), used: 1 };
  }
  return null;
}

/**
 * The text each gh call and git commit in `command` would post, with its repo:
 * [{ what, repo, texts: [{ label, text } | { label, file }] }]. repo is the --repo /
 * -R value (gh), the repos/<owner>/<name> path (gh api), else null (the repo of the
 * directory it runs in: `dir`). Heredoc and stdin bodies are not seen.
 */
export function outwardTexts(command, { cwd, env = process.env, home = os.homedir(), win = process.platform === "win32", exists = fs.existsSync } = {}) {
  const out = [];
  for (const c of splitCommands(tokenize(String(command ?? "")))) {
    const words = c.words ?? [];
    for (let i = 0; i + 1 < words.length; i++) {
      const b = baseName(words[i]);
      if (b !== "gh" && b !== "gh.exe") continue;
      const group = words[i + 1];
      if (group === "api") {
        const texts = [];
        let repo = null;
        for (let j = i + 2; j < words.length; j++) {
          const a = words[j];
          const f = flagValue(words, j, ["--field", "-F", "--raw-field", "-f"]);
          if (f) {
            const v = f.value ?? "";
            const eq = v.indexOf("=");
            if (eq > 0) {
              const val = v.slice(eq + 1);
              if (val.startsWith("@") && val.length > 1) texts.push({ label: `${v.slice(0, eq)} (file)`, file: val.slice(1) });
              else texts.push({ label: v.slice(0, eq), text: val });
            }
            j += f.used - 1;
            continue;
          }
          const inp = flagValue(words, j, ["--input"]);
          if (inp) {
            if (inp.value && inp.value !== "-") texts.push({ label: "--input", file: inp.value });
            j += inp.used - 1;
            continue;
          }
          const m = /^\/?repos\/([^/\s]+)\/([^/\s?]+)/.exec(a);
          if (m && !repo) repo = `${m[1]}/${m[2]}`;
        }
        if (texts.length) out.push({ what: "gh api", repo: normRepo(repo), dir: cwd ?? null, texts });
        continue;
      }
      const key = `${group} ${words[i + 2] ?? ""}`;
      const spec = GH_TEXT[key];
      if (!spec) continue;
      const texts = [];
      let repo = null;
      for (let j = i + 3; j < words.length; j++) {
        const r = flagValue(words, j, ["--repo", "-R"]);
        if (r) {
          repo = r.value;
          j += r.used - 1;
          continue;
        }
        const t = flagValue(words, j, spec.inline);
        if (t) {
          if (t.value !== null) texts.push({ label: words[j].split("=")[0].slice(0, 12), text: t.value });
          j += t.used - 1;
          continue;
        }
        const f = flagValue(words, j, spec.file);
        if (f) {
          if (f.value && f.value !== "-") texts.push({ label: words[j].split("=")[0].slice(0, 12), file: f.value });
          j += f.used - 1;
        }
      }
      if (texts.length) out.push({ what: `gh ${key}`, repo: normRepo(repo), dir: cwd ?? null, texts });
    }
  }
  // git commit -m / -F: the message is published with the next push.
  for (const inv of findGitInvocations(command, { cwd, env, home, win, exists })) {
    if (String(inv.sub ?? "").toLowerCase() !== "commit") continue;
    const texts = [];
    const args = inv.args;
    for (let j = 0; j < args.length; j++) {
      const m = flagValue(args, j, ["--message", "-m"]);
      if (m) {
        if (m.value !== null) texts.push({ label: "-m", text: m.value });
        j += m.used - 1;
        continue;
      }
      const f = flagValue(args, j, ["--file", "-F"]);
      if (f) {
        if (f.value && f.value !== "-") texts.push({ label: "-F", file: f.value, base: inv.dir });
        j += f.used - 1;
      }
    }
    if (texts.length) out.push({ what: "git commit", repo: null, dir: inv.dir, texts });
  }
  return out;
}

/**
 * Deny outward text to a shareable repo (outwardRepos) that carries
 * a leak-scan finding: a local path, this machine's name, a token shape, a
 * denylisted term. opts: scan(text) -> [{ line, rule, shown }] (masked),
 * repoOf(dir) -> owner/name or null, readFile, env, win, exists, cwd.
 */
export function outwardDecision(input, { scan, repoOf = () => null, readFile = (f) => fs.readFileSync(f, "utf8"), env = process.env, win = process.platform === "win32", exists = fs.existsSync, homeDir = os.homedir() } = {}) {
  const tool = input?.tool_name;
  if (tool !== "Bash" && tool !== "PowerShell") return null;
  const command = input?.tool_input?.command;
  if (typeof command !== "string" || !/\bgh\b|git/i.test(command) || tooLong(command)) return null;
  const cwd = input.cwd || process.cwd();
  const fl = pathFlavor(win);
  const repos = outwardRepos(env);
  for (const o of outwardTexts(command, { cwd, env, home: homeDir, win, exists })) {
    const repo = o.repo ?? (o.dir ? normRepo(repoOf(o.dir)) : null);
    if (!repo || !repos.has(repo)) continue;
    for (const t of o.texts) {
      let text = t.text;
      if (text === undefined) {
        const ex = expandWord(t.file, env, homeDir);
        if (ex === null) continue;
        try {
          text = readFile(fl.resolve(t.base ?? o.dir ?? cwd, ex));
        } catch {
          continue; // not written yet, or unreadable: fail open
        }
      }
      const hits = scan(String(text));
      if (!hits.length) continue;
      const list = hits.slice(0, 5).map((h) => `line ${h.line} ${h.rule} ${h.shown}`).join("; ");
      return {
        decision: "deny",
        reason: [
          `Dodd outward-text guard: the ${t.label} of this \`${o.what}\` for ${repo} has ${hits.length} leak-scan finding(s): ${list}${hits.length > 5 ? "; ..." : ""}.`,
          "Local paths, this machine's name and org terms must not reach this repo: replace them with placeholders (<org>, <workspace>, <home>) and run it again.",
          "If the text has to name them (an example path, say), give the user the command to run. Blocked, and not to be done in another way.",
        ].join(" "),
        repo,
        what: o.what,
      };
    }
  }
  return null;
}

const DEFAULT_BRANCHES = new Set(["main", "master"]);
/**
 * What a base clone may still do to stay usable: go back to its default branch
 * (`switch main`, `checkout master`), detach to try a ref (`switch --detach <ref>`,
 * the staging procedure), and fast-forward (`pull --ff-only`). Never on protected paths.
 */
export function baseAllowed(sub, args) {
  const s = String(sub ?? "").toLowerCase();
  const quiet = (a) => a === "-q" || a === "--quiet";
  const rest = args.filter((a) => !quiet(a));
  if (s === "switch") {
    if (rest.includes("--detach") || rest.includes("-d")) {
      return rest.every((a) => a === "--detach" || a === "-d" || !a.startsWith("-"));
    }
    return rest.length === 1 && DEFAULT_BRANCHES.has(rest[0]);
  }
  if (s === "checkout") return rest.length === 1 && DEFAULT_BRANCHES.has(rest[0]);
  if (s === "pull") return rest.includes("--ff-only") && rest.every((a) => a === "--ff-only" || !a.startsWith("-"));
  return false;
}
