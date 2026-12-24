// How the approval guard (lessons-hook.mjs) and the release hold (git-guard-lib.mjs) read a shell command: the commands
// that stand inside it, its plain variables, and the paths it writes.
//
// It only finds more to look at. What stands in a command is checked as before; what these functions return is checked
// besides, so a wrong reading here can stop a call and never lets one pass.

import os from "node:os";
import path from "node:path";

// ---------------------------------------------------------------------------
// The commands inside a command
// ---------------------------------------------------------------------------

/** A shell as the word that reads a here-document or a string: `bash`, `/bin/sh`, `powershell.exe`, `eval`. */
const SHELL_NAME = String.raw`(?:[\w./\\:-]*[\\/])?(?:(?:ba|z|da|k|a)?sh|powershell|pwsh|cmd|iex|invoke-expression|eval|source|wsl)(?:\.exe)?`;
const TO_SHELL_RE = new RegExp(String.raw`(?:^|[\s;&|(])${SHELL_NAME}(?=[\s;&|)]|$)`, "i");
/** The quoted text a shell is given: `bash -c "..."`, `cmd /c "..."`, `eval '...'`. */
const SHELL_ARG_RE = new RegExp(String.raw`(?:^|[\s;&|(])${SHELL_NAME}\s+(?:[-/][\w-]+\s+)*("(?:[^"\\]|\\[\s\S])*"|'[^']*')`, "gi");
const HEREDOC_RE = /<<-?[ \t]*(?:(['"])([A-Za-z_][\w.-]*)\1|(\\?)([A-Za-z_][\w.-]*))/y;
/** A here-document that is only printed: the form in which a commit or PR text is handed over. */
const PRINTED_RE = /^\s*cat\s+<<-?\s*(['"]?)([A-Za-z_][\w.-]*)\1[ \t]*\n[\s\S]*\n[^\S\n]*\2\s*$/;

/**
 * Read `text` from `i` up to `closer` ("" the end, ")" of a substitution, '"' of a string, "body" a here-document whose
 * substitutions run) and return where that is. Into `found`: `subs`, the substitutions at this level; `shells`,
 * here-documents that a shell reads; `cuts`, the places of the other here-documents, which are only text.
 */
function read(text, i, closer, found, ps, quiet = false) {
  const inText = closer === '"' || closer === "body";
  const escape = ps ? "`" : "\\";
  const docs = [];
  let depth = 0;
  for (; i < text.length; i++) {
    const c = text[i];
    if (c === escape) {
      i++;
      continue;
    }
    if (inText) {
      if (c === closer) return i;
    } else {
      if (c === "'") {
        const end = text.indexOf("'", i + 1);
        if (end > 0) i = end; // a stray apostrophe hides nothing
        continue;
      }
      if (c === '"') {
        i = read(text, i + 1, '"', found, ps, quiet);
        continue;
      }
      if (c === "#" && (i === 0 || /[\s;&|(]/.test(text[i - 1]))) {
        const end = text.indexOf("\n", i);
        if (end < 0) return text.length;
        i = end - 1;
        continue;
      }
      if (c === "<" && text[i + 1] === "<" && text[i + 2] !== "<" && text[i - 1] !== "<") {
        HEREDOC_RE.lastIndex = i;
        const m = HEREDOC_RE.exec(text);
        if (m) {
          docs.push({ end: m[2] ?? m[4], runs: !m[1] && !m[3] });
          i = HEREDOC_RE.lastIndex - 1;
          continue;
        }
      }
      if (c === "\n" && docs.length) {
        const line = text.slice(text.lastIndexOf("\n", i - 1) + 1, i).replace(/["']/g, "");
        for (const doc of docs.splice(0)) {
          const from = i + 1;
          let to = from;
          let next = text.length;
          while (to < text.length) {
            const nl = text.indexOf("\n", to);
            const stop = nl < 0 ? text.length : nl;
            if (text.slice(to, stop).trim() === doc.end) {
              next = stop;
              break;
            }
            to = nl < 0 ? text.length : nl + 1;
          }
          const body = text.slice(from, to);
          if (TO_SHELL_RE.test(line)) {
            if (!quiet) found.shells.push(body);
          } else {
            found.cuts.push([from, to]);
            if (doc.runs) read(body, 0, "body", { ...found, cuts: [] }, ps, quiet);
          }
          i = next; // the line end after it
        }
        continue;
      }
      if (c === "(") depth++;
      if (c === ")") {
        if (closer === ")" && depth === 0) return i;
        depth--;
      }
    }
    if (c === "$" && text[i + 1] === "(" && text[i + 2] === "(") {
      if (!inText) depth += 2;
      i += 2;
    } else if ((c === "$" || (!inText && (c === "<" || c === ">"))) && text[i + 1] === "(") {
      const end = read(text, i + 2, ")", found, ps, true);
      if (!quiet) found.subs.push(text.slice(i + 2, end));
      i = end;
    } else if (c === "`") {
      let end = i + 1;
      while (end < text.length && text[end] !== "`") end += text[end] === "\\" ? 2 : 1;
      if (!quiet) found.subs.push(text.slice(i + 1, end).replace(/\\([`\\$])/g, "$1"));
      i = end;
    }
  }
  return text.length;
}

/**
 * The commands a shell runs inside this one, at any depth (100 at most): substitutions, also those in a message or an
 * echo, and texts handed to a shell as a string or a here-document. A text that is only saved or printed is none.
 * `withoutMessages` empties the messages of a command, in which such a string is only named.
 */
export function innerCommands(command, { powershell = false, withoutMessages = (text) => text } = {}) {
  const out = [];
  const visit = (text, depth) => {
    const found = { subs: [], shells: [], cuts: [] };
    read(text, 0, "", found, powershell);
    let kept = text;
    for (const [from, to] of found.cuts.sort((a, b) => b[0] - a[0])) kept = kept.slice(0, from) + kept.slice(to);
    const given = [...withoutMessages(kept).matchAll(SHELL_ARG_RE)].map((m) => (m[1][0] === "'" ? m[1].slice(1, -1) : m[1].slice(1, -1).replace(/\\(["$`\\])/g, "$1")));
    for (const inner of [...found.subs, ...found.shells, ...given]) {
      if (!inner.trim() || out.length >= 100) continue;
      if (!PRINTED_RE.test(inner)) out.push(inner);
      if (depth < 4) visit(inner, depth + 1);
    }
  };
  if (/[$<>]\(|`|<<|\b(?:sh|powershell|pwsh|cmd|iex|eval)\b|\w(?:sh)\b/i.test(command)) visit(String(command), 0);
  return out;
}

// ---------------------------------------------------------------------------
// Plain variables
// ---------------------------------------------------------------------------

/** `NAME=value`, `$NAME = "value"` in PowerShell, with a value that is plain text or a new temporary folder. */
const SET_RE = /(?<=^|[\n;&|({]|\b(?:export|declare|local|readonly|set|then|do)\s)[ \t]*(?:\$(?:env:)?)?([A-Za-z_]\w*)[ \t]*=[ \t]*(?:"([^"$`\n]*)"|'([^'\n]*)'|"?(\$\(mktemp\b[^()\n]*\))"?|([^\s"'`$;&|()<>]+))(?=[\s;&|)}]|$)/g;
const LOOP_RE = /\bfor[ \t]+([A-Za-z_]\w*)[ \t]+in[ \t]+([^\n;$`()]+)(?=[;\n])/g;
/** A command longer than this is read as it stands. */
const FILL_MAX = 4000;

/** A here-document with a quoted end word: nothing in it is filled in. */
const QUOTED_DOC_RE = /<<-?[ \t]*(['"])([A-Za-z_][\w.-]*)\1[^\n]*\n[\s\S]*?\n[^\S\n]*\2(?=\s|$)/g;

/** The command with its plain variables filled in: one text for each value a variable gets, eight at most. [] when there are none. */
export function withVariables(text) {
  if (!text.includes("$") || text.length > 5 * FILL_MAX) return [];
  const command = text.replace(QUOTED_DOC_RE, "");
  if (command.length > FILL_MAX) return [];
  const out = new Set();
  let texts = [command];
  // Twice, because a value may hold another variable.
  for (let round = 0; round < 2; round++) {
    const next = new Set();
    for (const text of texts) {
      const values = new Map();
      const add = (name, value) => values.set(name, [...(values.get(name) ?? []), value]);
      for (const m of text.matchAll(SET_RE)) add(m[1], m[4] ? path.join(os.tmpdir(), "made-up").replace(/\\/g, "/") : m[2] ?? m[3] ?? m[5]);
      for (const m of text.matchAll(LOOP_RE)) for (const word of m[2].trim().split(/\s+/)) add(m[1], word.replace(/["']/g, ""));
      const most = Math.min(8, Math.max(0, ...[...values.values()].map((v) => v.length)));
      for (let k = 0; k < most; k++) {
        const filled = text.replace(/\$(?:\{(?:env:)?(\w+)\}|(?:env:)?(\w+))(?![ \t]*=[^=])/g, (all, a, b) => {
          const v = values.get(a ?? b);
          return v ? v[Math.min(k, v.length - 1)] : all;
        });
        if (filled !== text && filled.length <= 2 * FILL_MAX) next.add(filled);
      }
    }
    if (!next.size) break;
    texts = [...next].slice(0, 8);
    for (const text of texts) out.add(text);
  }
  return [...out].slice(-8);
}

// ---------------------------------------------------------------------------
// The paths a command writes
// ---------------------------------------------------------------------------

const REMOVE = new Set(["rm", "rmdir", "rd", "del", "erase", "unlink", "shred", "ri", "remove-item", "trash", "trash-put"]);
const MOVE = new Set(["mv", "move", "mi", "move-item", "ren", "rename", "rename-item", "rni"]);
const COPY = new Set(["cp", "copy", "cpi", "copy-item", "xcopy", "robocopy", "rsync", "install", "ln"]);
const WRITE = new Set(["tee", "touch", "truncate", "set-content", "add-content", "out-file", "new-item", "ni", "clear-content", "clc"]);
const BEFORE = /^(?:env|sudo|command|builtin|exec|nohup|time|call|then|do|else|if|while|!|&|\{|\()$/i;

/** The words of one simple command without their quotes, from its program on. */
export function commandWords(segment) {
  const words = [...String(segment).matchAll(/(?:"(?:[^"\\]|\\[\s\S])*"|'[^']*'|[^\s"'])+/g)].map(([w]) => w.replace(/^[({]+(?=.)/, "").replace(/"((?:[^"\\]|\\[\s\S])*)"|'([^']*)'/g, (all, a, b) => a ?? b));
  let i = 0;
  while (i < words.length && (/^[A-Za-z_]\w*=/.test(words[i]) || BEFORE.test(words[i]))) i++;
  if (/^cmd(\.exe)?$/i.test(words[i] ?? "")) {
    i++;
    while (/^\/\w$/.test(words[i] ?? "")) i++;
  }
  return words.slice(i);
}
export const programName = (word) => String(word ?? "").replace(/^.*[\\/]/, "").toLowerCase().replace(/\.exe$/, "");

/**
 * The words of a simple command (commandWords) that it writes: [{ word, how }]. `how`: "gone" (deleted or moved away),
 * "over" (a whole folder is written over it) or "write" (a file or folder is written there).
 */
export function writtenWords(words) {
  const out = [];
  const add = (how, list) => list.forEach((word) => word && out.push({ word: /[({]/.test(word) ? word : word.replace(/(?<=.)[)}]+$/, ""), how }));
  const args = [];
  for (let i = 1; i < words.length; i++) {
    const m = /^(?:\d|&|\*)?>{1,2}\|?(.*)$/.exec(words[i]);
    if (m && !m[1].startsWith("&")) add("write", [m[1] || words[++i]]);
    else if (!m && !/^\d?<{1,3}/.test(words[i])) args.push(words[i]);
  }
  const program = programName(words[0]);
  // cmd's own programs have options with a slash.
  const isOption = (w) => /^-./.test(w) || (/^(?:rmdir|rd|del|erase|copy|xcopy|robocopy|move|mklink)$/.test(program) && /^\/\w+(?::\S*)?$/.test(w));
  const plain = args.filter((w) => !isOption(w));
  const after = (re) => {
    const at = args.findIndex((w) => re.test(w));
    return at < 0 ? "" : args[at + 1];
  };
  if (REMOVE.has(program)) add("gone", plain);
  else if (MOVE.has(program)) {
    add("gone", plain.slice(0, -1));
    add("write", plain.slice(-1));
  } else if (COPY.has(program)) {
    const all = /^(?:rsync|robocopy)$/.test(program) || args.some((w) => /^-(?:\w*[rRa]\w*|-recursive|-archive)$|^-rec/i.test(w) || /^\/[se]$/i.test(w));
    // What a mirror doesn't find in its source is deleted at the target.
    const mirrors = args.some((w) => /^--del(?:ete(?:-\w+)*)?$|^\/(?:mir|purge)$/i.test(w));
    add(mirrors ? "gone" : all ? "over" : "write", [after(/^(?:-t|--target-directory|-destination)$/i) || (program === "robocopy" ? plain[1] : plain.at(-1))]);
  } else if (WRITE.has(program)) add("write", plain);
  else if (program === "mklink") add("write", plain.slice(0, 1));
  else if ((program === "sed" || program === "perl") && args.some((w) => /^-(?:\w*i|-in-place)/.test(w))) add("write", plain);
  else if (program === "find" && args.some((w, i) => w === "-delete" || (/^-(?:exec|execdir|ok|okdir)$/.test(w) && (REMOVE.has(programName(args[i + 1])) || MOVE.has(programName(args[i + 1])))))) {
    const first = args.findIndex((w) => /^[-(!]/.test(w));
    const name = after(/^-i?name$/);
    const from = args.slice(0, first);
    if (name) add("gone", (from.length ? from : ["."]).map((dir) => `${dir}/${name}`));
    else add(args.some((w) => /^-i?(?:path|wholename|regex|maxdepth|empty|newer\w*|size|[amc](?:time|min))$/.test(w)) ? "write" : "gone", from.length ? from : ["."]);
  } else if (program === "tar") {
    if (args.some((w, i) => /^--(?:extract|get)$/.test(w) || (i === 0 ? /^-?\w*x/ : /^-\w*x/).test(w))) add("over", [after(/^(?:-C|--directory)$/)]);
  } else if (program === "unzip") add("over", [after(/^-d$/)]);
  else if (program === "expand-archive") add("over", [after(/^-destinationpath$/i) || plain[1]]);
  return out;
}
