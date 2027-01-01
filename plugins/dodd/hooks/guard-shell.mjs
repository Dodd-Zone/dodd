// How the approval guard (lessons-hook.mjs) and the release hold (git-guard-lib.mjs) read a shell command: the commands
// that stand inside it, its plain variables, the program behind a wrapper, and the paths it writes.
//
// It only finds more to look at. What stands in a command is checked as before; what these functions return is checked
// besides, so a wrong reading here can stop a call and never lets one pass. No limit is silent: a list that was cut
// says so (`cut`), and the guards then judge the text as it stands.

import os from "node:os";
import path from "node:path";

/** A command for PowerShell with its curly quotes as straight ones, because PowerShell reads both alike. The text of a here-string stays. */
export function straightQuotes(text) {
  if (!/[\u2018-\u201e]/.test(text)) return text;
  const straight = (s) => s.replace(/[\u201c-\u201e]/g, '"').replace(/[\u2018-\u201b]/g, "'");
  const ends = [/\n['\u2018-\u201b]@/g, /\n["\u201c-\u201e]@/g];
  const starts = /@(?:(['\u2018-\u201b])|["\u201c-\u201e])[ \t]*\r?(?=\n)/g;
  let out = "";
  let from = 0;
  for (let m; (m = starts.exec(text)); ) {
    const end = ends[m[1] ? 0 : 1];
    if (!end) continue;
    end.lastIndex = starts.lastIndex;
    const last = end.exec(text);
    if (!last) {
      // None ends behind here, so no later one does either.
      ends[m[1] ? 0 : 1] = null;
      continue;
    }
    out += straight(text.slice(from, starts.lastIndex)) + text.slice(starts.lastIndex, last.index) + straight(last[0]);
    from = starts.lastIndex = end.lastIndex;
  }
  return out + straight(text.slice(from));
}
const ESCAPED_RE = /\\[^]|'[^']*'|"(?:[^"\\]|\\[^])*"|(?<![^\s;&|()]|\\[;&|()])#[^\n]*/g;
/** A command for Bash with each escaped quote outside a string as a plain letter, and the `\;` that ends a command of `find` as `+`: neither begins a string or ends a step. */
export const plainEscapes = (text) => (/\\["';]/.test(text) ? text.replace(ESCAPED_RE, (t) => (t === "\\;" ? "+" : /^\\["']$/.test(t) ? "_" : t)) : text);
/** The readings of a command that are judged: as it stands, in PowerShell also with straight quotes, and in Bash also with its escaped quotes as letters. */
export const quotesRead = (tool, text) => [...new Set([text, tool === "PowerShell" ? straightQuotes(text) : plainEscapes(text)])];

/**
 * Split a command into its simple commands at ; && || | and new lines outside quotes,
 * so `grep -E "a|b"` stays one command. With unbalanced quotes (`echo it's; rm x`)
 * it splits everywhere, so nothing hides behind a stray quote. `ends` gets what stands after each, where the quotes
 * are balanced.
 */
export function segmentsOf(text, ends = []) {
  const t = String(text);
  const out = [];
  let cur = "";
  let quote = "";
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (quote) {
      if (c === "\\" && quote === '"' && i + 1 < t.length) cur += c + t[++i];
      else {
        if (c === quote) quote = "";
        cur += c;
      }
      continue;
    }
    if (c === '"' || c === "'") quote = c;
    const two = t.slice(i, i + 2);
    if (two === "||" || two === "&&" || c === ";" || c === "|" || c === "\n") {
      out.push(cur);
      cur = "";
      ends.push(two === "||" || two === "&&" ? two : c);
      if (two === "||" || two === "&&") i++;
      continue;
    }
    cur += c;
  }
  if (quote) ends.length = 0;
  if (quote) return t.split(/\|\||&&|[;|\n]/);
  out.push(cur);
  return out;
}

// ---------------------------------------------------------------------------
// The words of a simple command
// ---------------------------------------------------------------------------

export const programName = (word) => String(word ?? "").replace(/^.*[\\/]/, "").toLowerCase().replace(/\.(?:exe|cmd)$/, "");

/** Words that only stand before a command. */
const BEFORE = /^(?:command|builtin|exec|call|then|do|else|elif|if|while|until|!|&|\{|\(|[\w-]+\(\)|try|finally)$/i;
/** Programs that run the one behind them, each with its options that take a value. */
const WRAPPERS = {
  env: /^(?:-u|--unset|-C|--chdir)$/,
  sudo: /^-[ughpCTRrtD]$/,
  doas: /^-[uC]$/,
  time: /^-[fo]$/,
  nohup: null,
  setsid: null,
  winpty: null,
  busybox: null,
  timeout: /^(?:-[sk]|--signal|--kill-after)$/,
  watch: /^(?:-n|--interval)$/,
  nice: /^(?:-n|--adjustment)$/,
  ionice: /^-[cnp]$/,
  stdbuf: /^-[ioe]$/,
  xargs: /^(?:-[InPdLsEa]|--(?:max-args|max-procs|delimiter|replace|arg-file))$/,
  parallel: /^(?:-[jPNnaISdEL]|--(?:jobs|colsep|arg-file|delimiter|max-args|max-procs|sshlogin|timeout|delay|joblog|results|tmpdir))$/,
  npx: /^(?:-p|--package)$/,
  pnpx: /^(?:-p|--package)$/,
  bunx: /^(?:-p|--package)$/,
};
/** `npm exec`, `pnpm dlx`: two words that run what follows. */
const RUNS_NEXT_RE = /^(?:npm (?:exec|x)|pnpm (?:exec|dlx)|yarn (?:exec|dlx)|bun x)$/;

/** `a{b,c}d` as `abd acd`; 64 words at most, else as it stands. */
function braces(word) {
  let out = [word];
  for (let round = 0; round < 6; round++) {
    const next = out.flatMap((w) => {
      const m = /^([^]*?)(?<!\$)\{([^{}\s]*,[^{}\s]*)\}([^]*)$/.exec(w);
      return m ? m[2].split(",").map((part) => m[1] + part + m[3]) : [w];
    });
    if (next.length > 64) return [word];
    if (next.length === out.length) break;
    out = next;
  }
  return out;
}

const ESCAPED = { n: "\n", t: "\t", r: "\r" };
/** The patterns that take a text apart, in two readings: a backslash before a quote is a letter of a path (PowerShell: .\'a b'), or makes the quote a letter (Bash: 'a'\''b'). */
const [PLAIN_READING, BASH_READING] = ["", String.raw`\\[\\"']|`].map((pair) => {
  const quoted = String.raw`"(?:[^"\\]|\\[^])*"|'[^']*'`;
  const escaped = String.raw`\$'(?:[^'\\]|\\[^])*'|`;
  return {
    split: new RegExp(String.raw`${pair}${quoted}|(?<=[^\s=<>(&*\\-])(?<!(?:^|\s)(?:\d|\{\w{1,64}\}))>{1,2}(?=[^>=])|(?<=[^\s&>(])&(?=>)`, "g"),
    word: new RegExp(String.raw`(?:${pair}${escaped}${quoted}|[^\s"'])+`, "g"),
    quotes: new RegExp(pair + escaped + quoted, "g"),
    plain: new RegExp(String.raw`${pair}\$'((?:[^'\\]|\\[^])*)'|"((?:[^"\\]|\\[^])*)"|'([^']*)'`, "g"),
  };
});
const DUP_ALONE_RE = /^(?:\d|\*)?>{1,2}&$/;
/** Stands before a quoted word that only looks like a redirect: in the place of the program it is the program's name (fromProgram). */
const TEXT_MARK = "\0";
const unmarked = (words) => words.map((w, i) => (w[0] === TEXT_MARK ? `${i ? "" : "./"}${w.slice(1)}` : w));
/** The same with each of them as an argument. */
const asArguments = (words) => words.map((w) => (w[0] === TEXT_MARK ? `./${w.slice(1)}` : w));
const allWords = (text) => markedWords(text).map((w) => (w[0] === TEXT_MARK ? w.slice(1) : w));
/** Every word of a text without its quotes, a redirect and its file as words of their own. A quoted `>&` is a text: it stands as `>&1`, which names no file and takes no word behind it. */
function markedWords(text, reading = PLAIN_READING) {
  const spaced = String(text).replace(reading.split, (m) => (/^[>&]/.test(m) ? ` ${m}` : m));
  return [...spaced.matchAll(reading.word)].flatMap(([w]) => {
    const word = /^\{(?:[^{}\s]*,[^{}\s]*\}|\w+\}[<>])/.test(w) ? w : w.replace(/^[({]+(?=.)/, "");
    if (!/["']/.test(word)) return braces(word);
    const plain = (s) => s.replace(reading.plain, (all, c, a, b) => (all[0] === "\\" ? all.slice(1) : c !== undefined ? c.replace(/\\([^])/g, (x, e) => ESCAPED[e] ?? e) : a ?? b));
    const whole = (s) => {
      const said = plain(s);
      if (!REDIRECT_RE.test(said) || REDIRECT_RE.test(s.replace(reading.quotes, "_"))) return said;
      return TEXT_MARK + (DUP_ALONE_RE.test(said) ? ">&1" : said);
    };
    // Braces count only outside quotes: `"a b"/{c,d}`.
    return /\{[^{}"'\s]*,[^{}"'\s]*\}/.test(word) ? braces(word).map(whole) : [whole(word)];
  });
}

/** The place after an assignment; a command in its value (`X=$(a b)`) is judged by itself (innerCommands). */
function afterValue(words, i) {
  let open = 0;
  for (; i < words.length; i++) {
    open += words[i].split("(").length - words[i].split(")").length;
    if (open <= 0) return i + 1;
  }
  return i;
}
/** A redirect that stands before the program, with its file in the same word (group 1) or in the next one. `<(a)` is none. `{fd}>` gives its number to a variable. */
const REDIRECT_RE = /^(?:(?:\d|&|\*|\{\w+\})?>{1,2}|(?:\d|\{\w+\})?(?:<>|<{1,3}-?))(?!\()([^]*)$/;
/** The words from the program on, and behind them the redirects that stand before it: `> a b c` as `b c > a`, `> a` as `: > a`. `until`: a wrapper that counts as the program. */
function fromProgram(words, until = "") {
  let rest = withoutBefore(words, until);
  const moved = [];
  while (REDIRECT_RE.test(rest[0] ?? "")) {
    let i = 0;
    for (; i < rest.length; ) {
      const m = REDIRECT_RE.exec(rest[i]);
      if (!m && !/^[A-Za-z_]\w*=/.test(rest[i])) break;
      const next = m ? i + (m[1] && m[1] !== "&" ? 1 : 2) : afterValue(rest, i);
      for (let at = i; m && at < next && at < rest.length; at++) moved.push(rest[at]);
      i = next;
    }
    rest = withoutBefore(rest.slice(i), until);
  }
  return moved.length ? Object.assign([...(rest.length ? rest : [":"]), ...moved], { behind: true }) : rest;
}
/** The words from the program on: without assignments, `do`, a label of `case`, and wrapper programs with their options. */
function withoutBefore(words, until = "") {
  let i = 0;
  const labels = /^case$/i.test(words[0] ?? "") ? words.findIndex((w, at) => at > 2 && w.endsWith(")")) : -1;
  if (labels > 0) i = labels + 1;
  else if (/^[^()\s]+\)$/.test(words[0] ?? "") && !REDIRECT_RE.test(words[0])) i = 1;
  for (;;) {
    while (i < words.length && (/^[A-Za-z_]\w*=/.test(words[i]) || BEFORE.test(words[i]))) i = words[i] === "(" && REDIRECT_RE.test(words[i + 1] ?? "") ? i + 1 : afterValue(words, i);
    if (/^function$/i.test(words[i] ?? "")) {
      i += 2;
      continue;
    }
    // `$x = Get-Content a`
    if (/^\$[\w:]+$/.test(words[i] ?? "") && words[i + 1] === "=") {
      i += 2;
      continue;
    }
    const name = programName(words[i]);
    if (until && name === until) break;
    // Git Bash writes `cmd //c rmdir //s //q x\\y`.
    if (name === "cmd") {
      i++;
      while (/^\/{1,2}\w$/.test(words[i] ?? "")) i++;
      return words.slice(i).map((w) => w.replace(/\\+/g, "/"));
    }
    if (Object.hasOwn(WRAPPERS, name) && i + 1 < words.length) {
      i++;
      for (; /^-./.test(words[i] ?? ""); i++) if (WRAPPERS[name]?.test(words[i])) i++;
      if (name === "timeout") i++;
      // `parallel 'rm {}'`: a command in one word.
      if (name === "parallel" && /\s/.test(words[i] ?? "")) words = [...words.slice(0, i), ...words[i].trim().split(/\s+/), ...words.slice(i + 1)];
      // `env $OPTIONS A=b node x`
      if (name === "env") while (/^\$\{?\w+\}?$/.test(words[i] ?? "") && i + 1 < words.length) i++;
      continue;
    }
    if (RUNS_NEXT_RE.test(`${name} ${words[i + 1]}`)) {
      i += 2;
      while (/^-/.test(words[i] ?? "")) i++;
      continue;
    }
    break;
  }
  return words.slice(i);
}

/** The words of one simple command without their quotes, from its program on. */
export const commandWords = (segment) => unmarked(fromProgram(markedWords(segment)));
/** The same where `&` may stand between two commands: each with its words. */
function commandsOf(segment, reading) {
  const out = [[]];
  for (const w of markedWords(segment, reading)) {
    if (w === "&" && out.at(-1).length) out.push([]);
    else out.at(-1).push(w);
  }
  return out.map((words) => {
    const from = fromProgram(words);
    // `parallel 'a {}; b {}' ::: x`: the files stand behind the command, which can be a whole text. So it counts as a program that isn't known, too.
    const whole = words.some((w) => programName(w) === "parallel") ? fromProgram(words, "parallel") : [];
    return programName(whole[0]) === "parallel" ? Object.assign(from, { whole }) : from;
  }).filter((words) => words.length);
}
/** Where a text can be read in more than one way: its readings, each with its commands, and each command with its words in one or two ways (a quoted `>` behind the program is an argument, or a redirect: `eval echo a '>' b`). What stops one of them stops the text. `behind`: a redirect stands before the program. `apart`: `parallel` runs it, so its `cd` moves nothing here. */
export function readingsOf(segment) {
  return (/\\["']/.test(segment) ? [PLAIN_READING, BASH_READING] : [PLAIN_READING]).map((reading) =>
    commandsOf(segment, reading).map((words) => Object.assign([unmarked(words), ...(words.some((w, i) => i && w[0] === TEXT_MARK) ? [asArguments(words)] : []), ...(words.whole ? [unmarked(words.whole)] : [])], { behind: words.behind, apart: Boolean(words.whole) })));
}

// ---------------------------------------------------------------------------
// The commands inside a command
// ---------------------------------------------------------------------------

/** A shell as the word that reads a here-document or a string: `bash`, `/bin/sh`, `powershell.exe`, `eval`. */
const SHELL_NAME = String.raw`(?:[\w./\\:-]*[\\/])?(?:(?:ba|z|da|k|a)?sh|powershell|pwsh|cmd|iex|invoke-expression|eval|source|wsl)(?:\.exe)?`;
const TO_SHELL_RE = new RegExp(String.raw`(?:^|[\s;&|(])${SHELL_NAME}(?=[\s;&|)]|$)`, "i");
/** The quoted text a shell is given: `bash -c "..."`, `cmd /c "..."`, `eval '...'`. */
const SHELL_ARG_RE = new RegExp(String.raw`(?:^|[\s;&|(])${SHELL_NAME}\s+(?:(?:-|/{1,2})[\w-]+\s+)*("(?:[^"\\]|\\[\s\S])*"|'[^']*')`, "gi");
/** `watch` gives its text to a shell too: `watch -n 5 '...'`. */
const WATCH_ARG_RE = /(?:^|[\s;&|(])watch\s+(?:-[^\s;&|(]+\s+(?:[\d.]+\s+)?)*("(?:[^"\\]|\\[^])*"|'[^']*')/g;
const HEREDOC_RE = /<<-?[ \t]*(?:(['"])([A-Za-z_][\w.-]*)\1|(\\?)([A-Za-z_][\w.-]*))/y;
/** A here-document that is only printed: the form in which a commit or PR text is handed over. */
const PRINTED_RE = /^\s*cat\s+<<-?\s*(['"]?)([A-Za-z_][\w.-]*)\1[ \t]*\n[\s\S]*\n[^\S\n]*\2\s*$/;
/** An interpreter that reads its code from the here-document or the pipe: `python - <<E`, `cat <<E | node`. */
const INTERPRETS_RE = /(?:^|[\s;&|(\\/])(?:node|deno|bun|tsx|python3?|py|ruby|php|perl)(?:\.exe)?(?:\s+--?\w[\w=:.-]*)*(?:\s+-(?=\s|$)|\s*(?=$|<<|[|;&)>]))/i;
/** How deep a command is read into itself, and how many commands inside one are. */
const DEPTH_MAX = 200;
const LEVELS_MAX = 8;
const INNER_MAX = 200;

/**
 * Read `text` from `i` up to `closer` ("" the end, ")" of a substitution, '"' of a string, "body" a here-document whose
 * substitutions run) and return where that is. Into `found`: `subs`, the substitutions at this level; `shells`,
 * here-documents that a shell reads; `cuts`, the places of the other here-documents, which are only text; `docs`, the
 * places of all; `codes`, those that an interpreter runs; `saved`, the places of
 * those that nothing runs; `limit.cut`, set when it is nested too deep to be read.
 */
function read(text, i, closer, found, ps, quiet = false, level = 0) {
  if (level > DEPTH_MAX) {
    found.limit.cut = true;
    return text.length;
  }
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
        i = read(text, i + 1, '"', found, ps, quiet, level + 1);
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
        // A title that holds the word (`--title "Read a bash command"`) is no shell.
        const line = text.slice(text.lastIndexOf("\n", i - 1) + 1, i).replace(/"[^"\n]*\s[^"\n]*"|'[^'\n]*\s[^'\n]*'/g, "_").replace(/["']/g, "");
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
          if (closer === "") found.docs.push([from, next]);
          const part = /[)}]\s*\|/.test(line) ? line : line.split(/;|&&|\|\|/).filter((s) => s.includes("<<")).join(";");
          if (TO_SHELL_RE.test(part)) {
            if (!quiet) found.shells.push(body);
          } else {
            const code = INTERPRETS_RE.test(part);
            if (code && !quiet) found.codes.push(body);
            if (closer === "" && !code && !(doc.runs && /\$\(|`/.test(body))) found.saved.push([from, to]);
            found.cuts.push([from, to]);
            if (doc.runs) read(body, 0, "body", { ...found, cuts: [], docs: [] }, ps, quiet, level + 1);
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
      const end = read(text, i + 2, ")", found, ps, true, level + 1);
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

const readAll = (text, powershell) => {
  const found = { subs: [], shells: [], codes: [], saved: [], cuts: [], docs: [], limit: { cut: false } };
  read(text, 0, "", found, powershell);
  return found;
};
/** The text without these places. In one pass: a copy of the text for each place takes seconds when there are thousands. */
function without(text, places) {
  let kept = "";
  let at = 0;
  for (const [from, to] of places.sort((a, b) => a[0] - b[0])) {
    kept += text.slice(at, from);
    at = Math.max(at, to);
  }
  return kept + text.slice(at);
}

/** The command without the texts of its here-documents; the rest of the line that begins one stays. */
export function withoutDocs(text, powershell = false) {
  if (!text.includes("<<")) return text;
  const { docs, cuts } = readAll(text, powershell);
  // One inside `$(cat <<E ...)` stays. A line of it that begins with `>` is a quotation there, not a redirect.
  let quoted = "";
  let at = 0;
  for (const [from, to] of cuts.sort((a, b) => a[0] - b[0])) {
    if (from < at) continue;
    quoted += text.slice(at, from) + text.slice(from, to).replace(/^([ \t]*)(>+)/gm, (all, before, marks) => before + ":".repeat(marks.length));
    at = to;
  }
  return without(quoted + text.slice(at), docs);
}

/** The command without the here-documents that are only saved or printed. The line that begins one stays, and so does each that a shell or an interpreter runs. */
export const withoutSaved = (text, powershell = false) => (text.includes("<<") ? without(text, readAll(text, powershell).saved) : text);

/** What takes the words of a here-document as paths, where that can change them. */
const TAKES_WORDS_RE = /\b(?:xargs|read)\b/;
const CHANGES_WORDS_RE = /\b(?:rm|rmdir|rd|del|unlink|shred|trash|rimraf|mv|cp|ln|tee|touch|truncate|chmod|chown|remove-item)\b|\bsed\s+-\w*i|>/;
/** How many here-documents and names of a loop are looked at. */
const DOC_WORDS_MAX = 200;
/** The last loop that reads lines: [where it begins, where what follows its names begins, its names], or null. */
function lastReadLoop(head) {
  const stop = Math.max(head.lastIndexOf(";"), head.lastIndexOf("\n"));
  const loop = [...head.slice(0, stop + 1).matchAll(/\bwhile\s+(?:IFS=\S*\s+)?read\s+(?:-\w+\s+)*(?=\w)/g)].at(-1);
  if (!loop) return null;
  const from = loop.index + loop[0].length;
  const rest = head.slice(from);
  return [loop.index, from + rest.search(/[;\n]/), /^\w+(?:[ \t]+\w+)*/.exec(rest)[0].split(/\s+/)];
}
/**
 * A command with the words of its here-documents written where `xargs` and `while read` take them, or "":
 * `xargs rm <<E` as `xargs rm a b`, `while read d; do rm $d; done <<E` as `for d in a b; do rm $d; done`.
 * null: there is more than can be read in time.
 */
export function withDocWords(command, powershell = false) {
  if (!command.includes("<<") || !TAKES_WORDS_RE.test(command) || !CHANGES_WORDS_RE.test(command)) return "";
  let text = command;
  let fed = false;
  const { docs } = readAll(command, powershell);
  if (docs.length > DOC_WORDS_MAX) return null;
  for (const [from, to] of docs.sort((a, b) => b[0] - a[0])) {
    if (text.length > READ_MAX) return null;
    const start = command.lastIndexOf("\n", from - 2) + 1;
    const line = command.slice(start, from - 1).replace(/<<-?[ \t]*(["']?)[\w.-]+\1/, "");
    const lines = command.slice(from, to).split("\n").slice(0, -1).map((l) => l.replace(/["'`$;&|<>()]/g, " ").split(/\s+/).filter(Boolean));
    /** The words that each line has from here on, each once. */
    const listed = (at = 0, end) => [...new Set(lines.flatMap((l) => l.slice(at, end)))].join(" ");
    const words = listed();
    const rest = text.slice(to);
    if (!words) continue;
    if (/\bxargs\b/.test(line)) {
      if (line.split("{}").length * words.length > READ_MAX) return null;
      text = `${text.slice(0, start)}${line.replace(/\bxargs\b[^|;&\n]*/, (x) => (x.includes("{}") ? x.replaceAll("{}", words) : `${x} ${words}`))}${rest}`;
      fed = true;
    } else if (/\bdone\b/.test(line.slice(Math.max(...[..."|;&"].map((c) => line.lastIndexOf(c))) + 1))) {
      const head = text.slice(0, start) + line;
      const loop = lastReadLoop(head);
      if (!loop) continue;
      const [begin, end, names] = loop;
      if (names.length > DOC_WORDS_MAX || names.length * words.length > READ_MAX) return null;
      // Each name gets its word of a line, the last one also the rest.
      const loops = names.map((name, i, all) => `for ${name} in ${listed(i, i < all.length - 1 ? i + 1 : undefined)}`).join("; ");
      text = `${text.slice(0, begin)}${loops}${head.slice(end)}${rest}`;
      fed = true;
    }
  }
  return fed ? text : "";
}

/** The files that a patch in a here-document changes, by the lines that name them. */
export const patchedFiles = (command) => (/\b(?:apply|patch)\b/.test(command) && command.includes("<<") ? [...new Set([...command.matchAll(/^(?:---|\+\+\+) (?:[abiwco]\/)?([^\t\n]+)/gm)].map((m) => m[1].trim()))].filter((w) => w !== "/dev/null") : []);
/** Does `git apply` with these options only look at the patch? `--apply`, also cut short, applies it all the same. */
const onlyShows = (args) => args.some((w) => /^--(?:check|stat|numstat|summary)$/.test(w)) && !args.some((w) => /^--ap/.test(w));
/** The folder in which a simple command applies a patch ("." where it stands), or "" for one that applies none. */
export function patchFolder(words) {
  const program = programName(words[0]);
  if (program === "patch") return words.includes("--dry-run") ? "" : ".";
  const git = program === "git" ? gitOf(words) : null;
  return /^(?:apply|am)$/.test(git?.sub ?? "") && !onlyShows(git.args) ? git.dir || "." : "";
}

/** A longer command isn't read step by step: the answer would come after the time limit of the hook. */
const READ_MAX = 300_000;
let last = {};
/** What the guards read of a command: { text, long }. A long one without the texts it saves; `long`: it is still too long, and its text as it stands decides. */
export function readable(command, powershell = false) {
  if (command.length <= READ_MAX) return { text: command, long: false };
  if (last.command !== command || last.powershell !== powershell) {
    const text = withoutSaved(command, powershell);
    last = { command, powershell, text, long: text.length > READ_MAX };
  }
  return last;
}

const CODE_ARG_RE = /\b(?:node|deno|bun|tsx|python3?|py|ruby|php|perl)(?:\.exe)?(?:\s+--?\w[\w=:.-]*)*?\s+(?:-\w*[ecpr]|--eval|--print)\s+("(?:[^"\\]|\\[^])*"|'[^']*')/gi;
/** The code that a command gives to an interpreter as an argument: `python -c "..."`, `node -e '...'`. */
export const codeArgs = (text) => [...text.matchAll(CODE_ARG_RE)].map((m) => (m[1][0] === "'" ? m[1].slice(1, -1) : m[1].slice(1, -1).replace(/\\(["$`\\])/g, "$1")));
/** The code that a command gives to an interpreter in a here-document. */
export const codeDocs = (text, powershell = false) => (text.includes("<<") ? readAll(text, powershell).codes : []);

const POSIX_SHELL_RE = /^(?:ba|z|da|k|a)?sh$/;
const POWERSHELL_RE = /^(?:powershell|pwsh)$/;
/** The text that a simple command gives to a shell to run, or "". `piped`: what the step before it prints into it. */
function textForShell(words, piped) {
  let [first, ...rest] = words;
  let name = programName(first);
  if (name === "find") {
    const at = rest.findIndex((w) => /^-(?:exec|execdir|ok|okdir)$/.test(w));
    if (at < 0) return "";
    [first, ...rest] = fromProgram(rest.slice(at + 1));
    name = programName(first);
  }
  if (name === "eval" || name === "iex" || name === "invoke-expression") return rest.join(" ");
  if (name === "trap") return rest[0] ?? "";
  if (name === "wsl") {
    while (/^-/.test(rest[0] ?? "")) rest = rest.slice(/^(?:-d|-u|--distribution|--user|--cd)$/.test(rest[0]) ? 2 : 1);
    return rest.length ? `${textForShell(rest, "")}\n${rest.join(" ")}` : "";
  }
  const posix = POSIX_SHELL_RE.test(name);
  if (!posix && !POWERSHELL_RE.test(name)) return "";
  const at = rest.findIndex((w) => (posix ? /^-[A-Za-z]*c$/ : /^-c(?:o(?:m(?:m(?:a(?:nd?)?)?)?)?)?$/i).test(w));
  if (at >= 0) return posix ? rest[at + 1] ?? "" : rest.slice(at + 1).join(" ");
  const here = rest.findIndex((w) => w.startsWith("<<<"));
  if (here >= 0) return rest[here].slice(3) || rest[here + 1] || "";
  // A shell without a script reads its commands from the pipe.
  return piped && !rest.some((w, i) => /^[^-<>]/.test(w) && !/^-[oO]$/.test(rest[i - 1] ?? "")) ? piped : posix ? "" : rest.filter((w) => !/^-/.test(w)).join(" ");
}
/** PowerShell takes an option with a dash, also a long one, or with a slash; Git Bash makes one slash of two. */
const POWERSHELL_OPTION_RE = /^(?:[-\u2013-\u2015]|\/{1,2}[\w?]+$)/i;
const POWERSHELL_COMMAND_RE = /^(?:[-\u2013-\u2015]{1,2}|\/{1,2})c(?:o(?:m(?:m(?:a(?:nd?)?)?)?)?)?$/i;
const POWERSHELL_FILE_RE = /^(?:[-\u2013-\u2015]{1,2}|\/{1,2})f(?:i(?:le?)?)?$/i;
/** Its options that take a value, also cut short, and the usual values. */
const POWERSHELL_VALUE_RE = /^\W+(?:e[ap]|if|wd|ex\w*|encodeda\w*|inp\w*|o(?:f|u\w*)?|v(?:e\w*)?|w|wi\w*|wo\w*|settings\w*|config\w*|cu\w*|ps\w*|to\w*|utc\w*)$/i;
const POWERSHELL_VALUES_RE = /^(?:bypass|unrestricted|remotesigned|allsigned|restricted|default|undefined|text|xml|normal|hidden|minimized|maximized|\d+(?:\.\d+)*)$/i;
/** The path of a script in one piece, not a text that ends with one. */
const POWERSHELL_PATH_RE = /^[^\s;|&<>(){}@"'`]+\.ps1$/i;
/**
 * Where that which PowerShell runs begins in its words, or -1 when that isn't plain: something else than options and their
 * usual values stands before it, or it doesn't begin like a command. `file`: it stands behind -File.
 */
export function powershellStart(words) {
  let i = 0;
  for (; POWERSHELL_OPTION_RE.test(words[i] ?? ""); i++) {
    if (POWERSHELL_COMMAND_RE.test(words[i])) return { start: i + 1, file: false };
    if (POWERSHELL_FILE_RE.test(words[i])) return { start: i + 1, file: true };
    if (POWERSHELL_VALUES_RE.test(words[i + 1] ?? "")) i++;
    else if (POWERSHELL_VALUE_RE.test(words[i])) return { start: -1, file: false };
  }
  const plain = i >= words.length || POWERSHELL_PATH_RE.test(words[i]) || /^(?:[a-z]|\.{0,2}[\\/])/i.test(words[i]);
  return { start: plain ? i : -1, file: false };
}
/** What textForShell reads, and for PowerShell also that which stands behind its options, whole. */
function textsForShell(words, piped) {
  const text = textForShell(words, piped);
  const rest = words.slice(1);
  const { start } = POWERSHELL_RE.test(programName(words[0])) ? powershellStart(rest) : { start: -1 };
  if (start < 0) return [text];
  const found = (rest[start] ?? "-") === "-" ? piped : rest.slice(start).join(" ");
  // The one change to `text`: it takes the "Bypass" of `-ExecutionPolicy Bypass` for the program, and the script behind it for
  // a file that this program writes. The script's own path is taken out, everything else stays.
  const plain = rest.filter((w) => !/^-/.test(w));
  const at = POWERSHELL_PATH_RE.test(rest[start] ?? "") && text === plain.join(" ") ? plain.indexOf(rest[start]) : -1;
  return [at > 0 ? plain.filter((_, i) => i !== at).join(" ") : text, found];
}
/** What echo or printf prints. */
function printed(words) {
  const name = programName(words[0]);
  if (name === "echo" || name === "write-output") return words.slice(1).filter((w) => !/^-[neE]+$/.test(w)).join(" ").replace(/\\n/g, "\n");
  return name === "printf" ? words.slice(1).join("\n").replace(/\\n/g, "\n") : "";
}

/**
 * The commands a shell runs inside this one, at any depth: substitutions, also those in a message or an echo, and texts
 * handed to a shell as a string, a here-document or through a pipe. A text that is only saved or printed is none.
 * `withoutMessages` empties the messages of a command, in which such a string is only named. `cut` on the list: there
 * are more than it holds. `rooms`: the same texts by their kind, each with a limit of its own, so that many of one kind
 * hide none of another: the usual ones, and those that only `watch`, code, or the reading behind PowerShell's options gives.
 */
export function innerCommands(command, { powershell = false, withoutMessages = (text) => text } = {}) {
  const out = [];
  const rooms = { usual: out, watch: [], code: [], behind: [] };
  let cut = false;
  const later = new Map();
  /** Texts of a kind of its own are read after the usual ones. */
  const wait = (kind, texts, depth) => {
    for (const inner of texts) if (depth < (later.get(`${kind} ${inner}`)?.depth ?? Infinity)) later.set(`${kind} ${inner}`, { kind, inner, depth });
  };
  const visit = (text, depth, into) => {
    const found = readAll(text, powershell);
    if (found.limit.cut) cut = true;
    const kept = without(text, found.cuts);
    const named = withoutMessages(kept);
    const [given, watched] = [SHELL_ARG_RE, WATCH_ARG_RE].map((re) => [...named.matchAll(re)].map((m) => (m[1][0] === "'" ? m[1].slice(1, -1) : m[1].slice(1, -1).replace(/\\(["$`\\])/g, "$1"))));
    const ends = [];
    let before = [""];
    const added = [];
    for (const [i, step] of segmentsOf(without(text, found.docs), ends).entries()) {
      const readings = readingsOf(step).map((commands) => commands.map(([words]) => words));
      for (const words of readings.flat()) for (const handed of ends[i - 1] === "|" ? before : [""]) {
        const [usual, ...more] = textsForShell(words, handed);
        given.push(usual);
        added.push(...more);
      }
      before = [...new Set(readings.map((commands) => (commands.length ? printed(commands.at(-1)) : "")))];
    }
    const all = new Set([...found.subs, ...found.shells, ...given]);
    wait("watch", watched, depth);
    wait("code", [...found.codes, ...codeArgs(kept)].flatMap(startedByCode), depth);
    wait("behind", added.filter((inner) => inner !== text && !all.has(inner)), depth);
    for (const inner of all) if (inner !== text && !take(inner, depth, into)) break;
  };
  /** Keep a text and read it too, as long as there is room. */
  const take = (inner, depth, into) => {
    if (!inner.trim()) return true;
    if (into.length >= INNER_MAX || depth >= LEVELS_MAX) {
      cut = true;
      return false;
    }
    if (!PRINTED_RE.test(inner)) into.push(inner);
    visit(inner, depth + 1, into);
    return true;
  };
  if (/[$<>]\(|`|<<|\b(?:sh|powershell|pwsh|cmd|iex|eval|trap|wsl|invoke-expression|watch)\b|\w(?:sh)\b/i.test(command) || STARTS_RE.test(command)) visit(String(command), 0, out);
  // The list grows while it is read: such a text can hold others.
  for (const { kind, inner, depth } of later.values()) if (!out.includes(inner)) take(inner, depth, rooms[kind]);
  return Object.assign(Object.values(rooms).flat(), { cut, rooms: Object.values(rooms) });
}

// ---------------------------------------------------------------------------
// Plain variables
// ---------------------------------------------------------------------------

/** A value: plain text, quoted or not, other variables, and a new temporary folder or the current one. */
const REF = String.raw`\$(?:\{[^{}\s]*\}|\((?:mktemp|pwd)\b[^()\n]*\)|(?![({]))`;
const VALUE = String.raw`(?:"(?:[^"$${"`"}]|${REF})*"|'[^']*'|[^\s"'${"`"}$;&|()<>]|${REF})+`;
const SET_RE = new RegExp(String.raw`(?<=^|[\n;&|({]|\b(?:export|declare|local|readonly|set|then|do)\s)[ \t]*(?:\$(?:env:)?)?([A-Za-z_]\w*)[ \t]*=[ \t]*(${VALUE})(?=[\s;&|)}]|$)`, "g");
const LOOP_RE = /\bfor(?:each)?[ \t]+([A-Za-z_]\w*)[ \t]+in[ \t]+([^\n;`()]+)(?=[;\n])/g;
// `\$(?=\w)`: only the sign, its name is read as text. `\$\w+` would have several ways to read each name, and try them all.
const NAME_RE = /\$(?:\{(?:env:)?(\w+)(?::?[-=]((?:[^{}$]|\$(?=\w)|\$\{\w+\})*))?\}|(?:env:)?(\w+))(?![ \t]*=[^=])/g;
const TEMP_RE = /^(?:TMPDIR|TEMP|TMP|RUNNER_TEMP)$/;
/** How much text the filled in commands of one call may have together, and how many they may be. */
const FILL_TEXT_MAX = 200_000;
const FILL_MAX = 64;

/** A here-document with a quoted end word: nothing in it is filled in. */
const QUOTED_DOC_RE = /<<-?[ \t]*(['"])([A-Za-z_][\w.-]*)\1([^\n]*)\n[\s\S]*?\n[^\S\n]*\2(?=\s|$)/g;

/** The names a text sets itself. */
export const namesSet = (text) => new Set([...text.matchAll(SET_RE)].map((m) => m[1]));

/**
 * The command with its plain variables filled in: one text for each value a variable gets, and for each combination of
 * them. [] when there are none. `cut` on the list: it doesn't hold them all.
 */
export function withVariables(text) {
  const out = [];
  out.cut = false;
  if (!text.includes("$")) return out;
  const command = text.replace(QUOTED_DOC_RE, "$3");
  const tmp = os.tmpdir().replace(/\\/g, "/");
  const values = new Map();
  const add = (name, value) => {
    const all = values.get(name) ?? values.set(name, new Set()).get(name);
    all.add(value);
  };
  const plain = (value) => value.replace(/"([^"]*)"|'([^']*)'/g, (all, a, b) => a ?? b).replace(/\$\(mktemp\b[^()\n]*\)/g, `${tmp}/made-up`).replace(/\$\(pwd\b[^()\n]*\)/g, "$PWD");
  for (const m of command.matchAll(SET_RE)) add(m[1], plain(m[2]));
  for (const m of command.matchAll(LOOP_RE)) for (const word of m[2].match(/(?:"[^"\n]*"|'[^'\n]*'|[^\s"'])+/g) ?? []) for (const one of braces(plain(word))) add(m[1], one);
  /** The names that a text uses, also through the value of another. */
  const uses = (t, into = new Set()) => {
    for (const m of t.matchAll(NAME_RE)) {
      const name = m[1] ?? m[3];
      if (m[2]?.includes("$")) uses(m[2], into);
      if (!values.has(name) || into.has(name)) continue;
      into.add(name);
      for (const v of values.get(name)) uses(v, into);
    }
    return into;
  };
  // Every combination counts only for names that meet in one step.
  let groups = [];
  for (const step of new Set(segmentsOf(command))) {
    const names = step.includes("$") ? uses(step) : [];
    if (!names.size) continue;
    const met = groups.filter((g) => [...names].some((n) => g.has(n)));
    groups = [...groups.filter((g) => !met.includes(g)), new Set([...met.flatMap((g) => [...g]), ...names])];
  }
  const lists = groups.map((g) => [...g].map((name) => [name, [...values.get(name)]]));
  const sizes = lists.map((g) => g.reduce((n, [, l]) => n * l.length, 1));
  const all = Math.max(1, ...sizes);
  const most = Math.max(1, Math.min(FILL_MAX, Math.floor(FILL_TEXT_MAX / Math.max(1, command.length))));
  let count = all;
  if (all > most) {
    // Not every combination: each value once, beside the others in step.
    out.cut = true;
    count = Math.min(most, Math.max(...lists.flatMap((g) => g.map(([, l]) => l.length))));
  }
  const seen = new Set([text, command]);
  for (let k = 0; k < count; k++) {
    const chosen = new Map(lists.flatMap((g, i) => {
      let rest = k % sizes[i];
      return g.map(([name, l]) => {
        const value = l[sizes[i] > most ? k % l.length : rest % l.length];
        rest = Math.floor(rest / l.length);
        return [name, value];
      });
    }));
    const fill = (t, depth, inside) => t.replace(NAME_RE, (ref, a, other, b) => {
      const name = a ?? b;
      if (inside === name || depth > 6) return other ?? ref;
      if (other !== undefined && !values.has(name) && !TEMP_RE.test(name)) return fill(other, depth + 1, name);
      const value = chosen.get(name) ?? (values.has(name) ? undefined : other ?? (TEMP_RE.test(name) ? tmp : undefined));
      return value === undefined ? ref : fill(value, depth + 1, name);
    });
    const filled = fill(command, 0, "");
    if (filled.length > FILL_TEXT_MAX) out.cut = true;
    else if (!seen.has(filled)) {
      seen.add(filled);
      out.push(filled);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// PowerShell on one line
// ---------------------------------------------------------------------------

/** What only PowerShell writes like this: a cmdlet, a block behind brackets or a pipe, a list of files to delete. */
const CMDLET_RE = /[^(]\)\s*\{|\|\s*(?:%|foreach)\s*\{|\b(?:ri|rm|rd|rmdir|del|erase)\s[^\n;|]*,|\b(?:add|clear|copy|expand|foreach|get|join|move|new|out|remove|rename|resolve|set|test|where|write)-[a-z]{3,}/i;
/** Options whose values are no path that is written. */
const PS_VALUE_RE = /\s-(?:exclude|include|errora\w*|ea|encoding|value)[\s:]+(?:"[^"]*"|'[^']*'|[^\s,;|{}"']+)(?:\s*,\s*(?:"[^"]*"|'[^']*'|[^\s,;|{}"']+))*/iy;
const PS_LIST_RE = /(?:^|[\n;])([^\n;]*)\|\s*(?:foreach-object|foreach|%)\s*(?:-process\s*)?$/i;
const PS_LOOP_RE = /\bforeach\s*\(\s*\$(\w+)\s+in\s+([^\n]*)\)\s*$/i;

/** What makes a list shorter before something is deleted from it. */
export const FILTERS_RE = /^(?:grep|egrep|rg|where-object|\?|where|select-string|head|tail|select-object)$/;
/** A filter by age or size doesn't say which files are meant, unless it also names some. */
const BY_AGE_RE = /\b(?:LastWriteTime|LastAccessTime|CreationTime|Length)(?:Utc)?\b/i;
const BY_NAME_RE = /\b(?:Name|BaseName|FullName|Extension|Directory|DirectoryName|PSPath)\b|\$(?:_|PSItem)\s+-[ci]?(?:not)?(?:like|match|eq|in)\b/i;
export const onlyByAge = (text) => BY_AGE_RE.test(text) && !BY_NAME_RE.test(text);
/**
 * What a `grep -v` does with a list: "keeps" when none of these paths is taken out of it, "drops" when all are, and nothing when it
 * takes some, or can't be read. Only plain text is read, with `.` for any character and a bar between two.
 */
export function grepLeaves(words, paths) {
  const program = programName(words[0]);
  if (!/^(?:grep|egrep|rg)$/.test(program)) return "";
  const flags = [];
  const plain = [];
  const patterns = [];
  for (let i = 1; i < words.length; i++) {
    const w = words[i];
    if (w === "--invert-match") flags.push("v");
    // What stands behind an `e` in one word is the pattern itself.
    else if (/^-(?=.)[vnizZEFwa]*e?$/.test(w)) {
      flags.push(...w.slice(1));
      if (w.includes("e")) patterns.push(words[++i] ?? "");
    } else if (/^-/.test(w)) return "";
    else plain.push(w);
  }
  if (!patterns.length) patterns.push(plain.shift() ?? "");
  if (!flags.includes("v") || flags.includes("F") || plain.length) return "";
  // Without `-E`, only `\|` stands between two names; the other bar is a character, which none of these paths has.
  const bars = program !== "grep" || flags.includes("E") ? /(?<!\\)\|/ : /\\\|/;
  const parts = patterns.flatMap((p) => p.split(bars)).filter((p) => !p.includes("|"));
  const small = (s) => (flags.includes("i") ? s.toLowerCase() : s);
  const asked = [];
  for (const part of parts) {
    const inner = part.replace(/^\^|\$$/g, "");
    if (!inner || inner.length > 200 || /[^\w./ \\-]|\\(?![./-])/.test(inner)) return "";
    asked.push({ glob: `*${small(inner).replace(/\\?(.)/g, (m, c) => (m === "." ? "?" : c))}*`, whole: inner === part && !flags.includes("w") });
  }
  const taken = (path, sure) => asked.some(({ glob, whole }) => (whole || !sure) && findMatches(glob, small(path)));
  if (!paths.some((path) => taken(path, false))) return "keeps";
  return paths.every((path) => taken(path, true)) ? "drops" : "";
}
/**
 * Does this `find` list only what lies in the folder it runs in, each path with `./` before it? Not that folder itself, which holds
 * the rest, and not another one, nor in a form of its own.
 */
export function listsInside(words) {
  const first = words.findIndex((w, at) => at > 0 && /^(?:-(?![HLP]$)|\\?[(!])/.test(w));
  const tests = first < 0 ? [] : words.slice(first);
  const from = words.slice(1, first < 0 ? undefined : first).filter((w) => !/^-/.test(w));
  // With `-L` a link can show the same files under another name.
  if (words.some((w) => /^-(?:L|follow)$/.test(w)) || from.some((w) => !/^\.\/?$/.test(w)) || tests.some((w) => /^-(?:exec|execdir|ok|okdir|f?ls|f?printf|fprint0?|files0-from)$/.test(w))) return false;
  const simple = !tests.some((w) => /^(?:-o|-or|,|-not|\\?[(!])$/.test(w));
  return tests.some((w, at) => (w === "-mindepth" && Number(tests[at + 1]) >= 1) || (simple && w === "-type" && tests[at + 1] === "f"));
}
/** A filter whose block begins here, and steps that hand on a list whole: a filter by age or size, an order. */
const PS_FILTER_RE = /(?:^|[\n;])([^\n;]*)\|\s*(?:where-object|where|\?)\s*(?:-filterscript\s*)?$/i;
const PS_JOIN_RE = /\(\s*join-path\s+(?:-path\s+)?([^\s()]+)\s+(?:-childpath\s+)?([^\s()]+)\s*\)/gi;
const PS_LISTS_RE = /(?:^|[\n;|(])\s*(?:get-childitem|gci|ls|dir)(?:\s[^\n;|]*)?$/i;
const PS_ORDER_RE = /^\s*(?:sort|sort-object)\b/i;

/** What a step of PowerShell lists: the words of `'a' 'b'`, the names in the folder of `Get-ChildItem x`. */
function listed(step) {
  const words = allWords(step.replace(/^[\s(@]+|[\s)]+$/g, "")).map((w) => w.replace(/^@?\(+|\)+$/g, ""));
  const program = programName(words[0]);
  if (program === "echo") return words.slice(1);
  if (!/^(?:get-childitem|gci|ls|dir|get-item|gi)$/.test(program)) return /["']/.test(step) && !/-\w+/.test(words[0] ?? "") ? words : [];
  const at = words.findIndex((w) => /^-filter$/i.test(w));
  const filter = at > 0 ? words[at + 1] : "*";
  // The value of `-Depth` or `-Attributes` is no folder.
  const paths = words.filter((w, i) => i > 0 && !/^-/.test(w) && !(at > 0 && i === at + 1) && !/^-(?:dep\w*|at\w*)$/i.test(words[i - 1]));
  return /item$|^gi$/.test(program) && program !== "get-childitem" ? paths : (paths.length ? paths : ["."]).map((p) => (/[*?]/.test(p) ? p : `${p.replace(/\/+$/, "")}/${filter}`));
}

/** The files that a folder can hold and that are protected by their name. */
const HELD_FILES = ["settings.json", "settings.local.json", "hooks.json", "config.toml", "machine.yaml", "pack-grants.json", "project-grants.json"];
/** The same before a filter by age or an order, where `said` is its `-Include` and `-Exclude`: the names they give, and with `-File` no folder. */
function listedOf(step, said) {
  const option = (re) => allWords(re.exec(said)?.[1].replaceAll(",", " ") ?? "");
  const [include, exclude] = [option(/-include[\s:]+((?:(?!\s-)[^])*)/i), option(/-exclude[\s:]+((?:(?!\s-)[^])*)/i)];
  // PowerShell also takes the beginning of an option.
  const deep = /\s-(?:r|re|rec\w*|s|d|de|dep\w*)\b/i.test(step);
  return listed(step).flatMap((p) => {
    if (!p.endsWith("/*")) return [p];
    if (include.length) return include.map((name) => p.slice(0, -1) + name);
    // It leaves nothing out of .dodd itself.
    if (!deep && !/(?:^|\/)\.dodd\/\*$/i.test(p.replaceAll("\\", "/")) && exclude.some((name) => name.toLowerCase() === ".dodd")) return [];
    return !deep && /\s-file\b/i.test(step) ? HELD_FILES.map((name) => p.slice(0, -1) + name) : [p];
  });
}

/**
 * A PowerShell command with each block as steps of its own, lists without their commas, and the loops in the form that
 * withVariables fills in: `foreach ($x in 'a','b') { }` and `'a','b' | ForEach-Object { $_ }`. "" for another shell's.
 */
export function powershellForm(command, powershell = false) {
  if ((!powershell && !CMDLET_RE.test(command)) || !/[{,]/.test(command)) return "";
  const text = command.replace(/\\/g, "/");
  const blocks = [];
  let out = "";
  let count = 0;
  // Only the end of what is written so far says where a block belongs.
  const tail = () => out.slice(-2000);
  const named = () => blocks.findLast((b) => b?.name)?.name;
  /** What the filter that closed last let through, and what the steps before a pipe list: through each filter by age or size. */
  let handedOn = [];
  /** The options that are left out of what is written, and where they stood. */
  const left = [];
  const listOf = (steps, filtered = false) => {
    const parts = steps.split("|");
    const all = parts.length;
    while (parts.length > 1 && (PS_ORDER_RE.test(parts.at(-1)) || (/^\s*(?:where-object|where|\?)\s/i.test(parts.at(-1)) && onlyByAge(parts.at(-1))))) parts.pop();
    if (parts.every((part) => !part.trim())) return handedOn;
    const through = filtered || parts.length < all;
    // `gci (Join-Path $PWD dist)` lists that one folder, not each of its parts.
    const step = current(through ? parts.at(-1).replace(PS_JOIN_RE, "$1/$2") : parts.at(-1));
    const names = listed(step);
    if (!through) return names;
    // Names that aren't written out, behind a filter: `$_` also stays as it is, a name that isn't known.
    const unread = names.length > 0 && (/\(/.test(step.replace(/^[\s(@]+/, "")) || names.some((v) => /[*?]/.test(v.replace(/\/\*$/, ""))));
    const begins = Math.max(out.lastIndexOf("\n"), out.lastIndexOf(";"));
    const meant = listedOf(step, left.filter((l) => l.at > begins).map((l) => l.text).join(" "));
    return unread ? [...meant, "$_"] : meant;
  };
  const loop = (name, values) => (values.length ? `\nfor ${name} in ${values.map((v) => (v.includes("'") ? v : `'${v}'`)).join(" ")}\n` : "\n");
  const current = (s) => (named() ? s.replace(/\$_(?!\w)(?:\.(?:FullName|PSPath|Path)\b)?|\$\(\$_(?:\.(?:FullName|PSPath|Path))?\)/gi, () => `\${${named()}}`) : s);
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "`") {
      out += text.slice(i, i + 2);
      i++;
    } else if (c === '"' || c === "'") {
      const end = text.indexOf(c, i + 1);
      if (end < 0) return "";
      // A step that begins with a text only hands it on.
      if (/(?:^|[\n;])[\s(@]*$/.test(tail())) out += "echo ";
      const s = text.slice(i, end + 1);
      out += c === '"' ? current(s) : s;
      i = end;
    } else if (c === "{") {
      const list = /^\{(?:[^{}\s]*,[^{}\s]*)?\}/.exec(text.slice(i, i + 300))?.[0];
      if (list) {
        out += list;
        i += list.length - 1;
      } else if (/[$@]/.test(text[i - 1] ?? "")) {
        const end = text.indexOf("}", i);
        if (end < 0) return "";
        out += text.slice(i, end + 1);
        i = end;
      } else {
        const each = PS_LOOP_RE.exec(tail());
        const piped = each ? null : PS_LIST_RE.exec(tail());
        const name = piped ? `_ps${++count}` : "";
        const filter = each || piped ? null : PS_FILTER_RE.exec(tail());
        blocks.push(name ? { name } : filter ? { filter: listOf(filter[1], true), from: i } : null);
        out += each ? loop(each[1], listed(each[2])) : piped ? loop(name, listOf(piped[1])) : "\n";
        handedOn = [];
      }
    } else if (c === "}") {
      const closed = blocks.pop();
      handedOn = closed?.filter && onlyByAge(text.slice(closed.from, i)) ? closed.filter : [];
      out += "\n";
    } else if (c === "." && /^\.\w+\([^()\n]*\)/.test(text.slice(i, i + 300))) {
      // The commas of a method divide no list: `'a/b'.Replace('/', '-')`.
      const call = /^\.\w+\([^()\n]*\)/.exec(text.slice(i, i + 300))[0];
      out += call.replace(/\s+/g, "");
      i += call.length - 1;
    } else if (c === ",") out += " ";
    else if (c === "$" && text[i + 1] === "_" && !/\w/.test(text[i + 2] ?? "")) {
      const ref = /^\$_(?:\.(?:FullName|PSPath|Path)\b)?/i.exec(text.slice(i, i + 14))[0];
      out += current(ref);
      i += ref.length - 1;
    } else {
      PS_VALUE_RE.lastIndex = i;
      const skipped = /\s/.test(c) && text[i + 1] === "-" ? PS_VALUE_RE.exec(text)?.[0] : "";
      if (skipped) left.push({ at: out.length, text: skipped });
      if (skipped) i += skipped.length - 1;
      // A list of names with commas goes, but not that there was one: such a list isn't of the whole folder.
      out += skipped ? (/^\s-(?:in|ex)clude/i.test(skipped) && PS_LISTS_RE.test(tail()) ? " -names " : " ") : c;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// What code writes
// ---------------------------------------------------------------------------

const TEXT = String.raw`(["'\`])([^"'\`\n]+)\1`;
const NAME = String.raw`([A-Za-z_]\w*)(?=\s*[,)])`;
/** What deletes, moves or writes in code, with its path as the first thing in the brackets, or the second for a copy. */
const CODE_FORMS = [
  ["gone", String.raw`\b(?:rm|rmdir|unlink|rename|rmtree|removedirs|move)(?:Sync)?\(\s*`, ""],
  ["gone", String.raw`\bos\.(?:remove|replace)\(\s*`, ""],
  ["write", String.raw`\b(?:writeFile|appendFile)(?:Sync)?\(\s*`, ""],
  ["write", String.raw`\b(?:shutil\.(?:copy2?|copyfile|copytree|move)|os\.(?:rename|replace)|(?:copyFile|cp|rename)(?:Sync)?)\(\s*[^,()\n]+,\s*`, ""],
  ["write", String.raw`\bopen\(\s*`, String.raw`\s*,\s*(?:mode\s*=\s*)?["'][rbt]*[wax+]`],
  ["gone", String.raw`\bPath\(\s*`, String.raw`\s*\)\.(?:unlink|rename|replace|rmdir)\(`],
  ["write", String.raw`\bPath\(\s*`, String.raw`\s*\)\.(?:write_text|write_bytes|touch|open\(\s*["'][rbt]*[wax+])`],
];
const CODE_RES = CODE_FORMS.map(([how, before, after]) => [how, new RegExp(before + TEXT + after, "g"), new RegExp(before + NAME + after, "g")]);
const METHOD_RE = /\b([A-Za-z_]\w*)\.(?:(unlink|rename|rmdir)|write_text|write_bytes)\(/g;
const STRING_RE = new RegExp(TEXT, "g");

/** Where the texts of a piece of code stand: code in them is only a text, for example what a script puts into a source file. */
function textPlaces(code) {
  const places = [];
  for (let i = 0; i < code.length; i++) {
    const c = code[i];
    if (c !== "'" && c !== '"' && c !== "`") continue;
    const three = c !== "`" && code.startsWith(c.repeat(3), i);
    let end = i + (three ? 3 : 1);
    if (three) end = code.indexOf(c.repeat(3), end);
    else while (end < code.length && code[end] !== c && (c === "`" || code[end] !== "\n")) end += code[end] === "\\" ? 2 : 1;
    // One that doesn't end is an apostrophe in a comment.
    if (end < 0 || end >= code.length || (!three && code[end] !== c)) continue;
    places.push([i, end]);
    i = three ? end + 2 : end;
  }
  return places;
}
/** Says of a match whether it is code, and not in one of these texts. */
const outsideOf = (places) => (m) => {
  let [low, high] = [0, places.length];
  while (low < high) {
    const mid = (low + high) >> 1;
    if (places[mid][1] < m.index) low = mid + 1;
    else high = mid;
  }
  return !(places[low] && places[low][0] < m.index);
};

/** Code that starts a command: `os.system('...')`, `subprocess.run([...])`, `execSync('...')`, `spawn('rm', [...])`. */
const STARTS_RE = /\bos\.(?:system|popen)\(|\bsubprocess\.(?:run|call|check_call|check_output|Popen|getoutput|getstatusoutput)\(|(?<![\w.])exec\(|\b(?:execSync|(?:execFile|spawn)(?:Sync)?)\(/;
/** What else stands in the call, with up to four brackets inside each other. */
const REST = [1, 2, 3, 4].reduce((inner) => String.raw`(?:[^()]|\(${inner}*\))`, "[^()]");
const startedRe = (list) => new RegExp(String.raw`(?:${STARTS_RE.source})\s*(?:([rf]?)(["'\`])((?:\\[^]|(?!\2)[^\\])*)\2\s*(?:,\s*(${list}))?|(${list}))(${REST}{0,400})`, "y");
const STARTED_RE = startedRe(String.raw`\[[^\]]*\]`);
/** For the code behind its last `]`: no list ends there, and looking for its end from each start would take too long. */
const STARTED_NO_LIST_RE = startedRe("(?!)");
/**
 * The commands that a piece of code starts with a text or a list that is written out. What is filled into a text becomes
 * a path of its own (`f'rm -rf {tmp}/x'`); a call that names its folder is left out, because that isn't read here.
 */
function startedByCode(code) {
  if (!STARTS_RE.test(code)) return [];
  const isCode = outsideOf(textPlaces(code));
  const list = (s) => [...(s ?? "").matchAll(STRING_RE)].map((m) => (/^[\w./:=@\\-]+$/.test(m[2]) ? m[2] : `'${m[2].replaceAll("'", "")}'`)).join(" ");
  const found = [];
  const lastList = code.lastIndexOf("]");
  const starts = new RegExp(STARTS_RE.source, "g");
  for (let s; (s = starts.exec(code)); ) {
    const re = s.index < lastList ? STARTED_RE : STARTED_NO_LIST_RE;
    re.lastIndex = s.index;
    const m = re.exec(code);
    if (m) found.push(m);
    starts.lastIndex = m ? re.lastIndex - m[6].length : s.index + 1; // the rest of the call can start one too
  }
  return found.filter((m) => isCode(m) && !/\bcwd\b/.test(m[6])).map(([, form, quote, text, args, alone]) => {
    const filled = form === "f" ? /\{[^{}]*\}/g : quote === "`" ? /\$\{[^{}]*\}/g : null;
    return text === undefined ? list(alone) : `${(filled ? text.replace(filled, "/made-up") : text).replace(/\\(["'`\\])/g, "$1")} ${list(args)}`.trim();
  });
}
/** A path that is put together: a part of it alone says nothing. */
const JOINS_RE = /\b(?:join|resolve|joinpath)\(|\+|["'`)]\s*\/|\/\s*["'`]|\$\{/;

/**
 * The paths that code writes, deletes or moves: [{ word, how, named }]. For a path in a variable (`named`) the texts that
 * the variable gets in the code, also through others; when it gets none there, every text of the code. What stands inside
 * a text of the code isn't code.
 */
export function codeWrites(code) {
  const out = [];
  const places = textPlaces(code);
  const isCode = outsideOf(places);
  /** The texts of one line of one path in a part of the code. */
  const texts = (s, from) => {
    const joined = JOINS_RE.test(s);
    const all = places.filter(([a]) => a >= from && a < from + s.length).map(([a, b]) => code.slice(a, b).replace(/^["'`]{3}|^["'`]/, ""));
    return all.filter((w) => !/\n/.test(w)).filter((w) => /\w/.test(w) && (!joined || /[^\\/][\\/]/.test(w)));
  };
  const given = (name, seen) => {
    if (seen.has(name) || seen.size > 20) return [];
    seen.add(name);
    const lines = [...code.matchAll(new RegExp(String.raw`(?:(?<![\w.])${name}\s*=(?!=)|\bfor\s*\(?\s*(?:const |let |var )?${name}\s+(?:in|of)\s)([^\n;]*)`, "g"))].filter(isCode).map((m) => [m[1], m.index + m[0].length - m[1].length]);
    if (!lines.length) return null;
    return lines.flatMap(([line, from]) => [...texts(line, from), ...[...line.replace(STRING_RE, "").matchAll(/(?<![\w.])[A-Za-z_]\w*(?![\w(])/g)].flatMap((m) => given(m[0], seen) ?? [])]);
  };
  const byName = (name, how) => {
    for (const word of new Set(given(name, new Set()) ?? texts(code, 0))) out.push({ word, how, named: true });
  };
  for (const [how, literal, variable] of CODE_RES) {
    for (const m of code.matchAll(literal)) if (isCode(m)) out.push({ word: m[2], how });
    for (const m of code.matchAll(variable)) if (isCode(m)) byName(m[1], how);
  }
  for (const m of code.matchAll(METHOD_RE)) if (isCode(m) && !/^(?:os|fs|fsp|shutil|promises)$/.test(m[1])) byName(m[1], m[2] ? "gone" : "write");
  return out;
}

// ---------------------------------------------------------------------------
// The paths a command writes
// ---------------------------------------------------------------------------

const REMOVE = new Set(["rm", "rmdir", "rd", "del", "erase", "unlink", "shred", "srm", "ri", "remove-item", "trash", "trash-put", "rimraf", "del-cli"]);
const MOVE = new Set(["mv", "move", "mi", "move-item", "ren", "rename", "rename-item", "rni"]);
const COPY = new Set(["cp", "copy", "cpi", "copy-item", "xcopy", "robocopy", "rsync", "install", "ln"]);
const WRITE = new Set(["tee", "touch", "truncate", "set-content", "add-content", "out-file", "new-item", "ni", "clear-content", "clc"]);
/** The programs whose written paths writtenWords knows, so that nothing else has to be said about them. */
const KNOWN = new Set([...REMOVE, ...MOVE, ...COPY, ...WRITE, "mklink", "mkdir", "md", "find", "tar", "bsdtar", "zip", "unzip", "expand-archive", "patch", "dd"]);

/** The tests of `find` for an age or a size. */
export const AGED_RE = /^-(?:(?:a|c|m|B)?newer\w*|size|[amcB](?:time|min))$/;
/** Does this `find` list only the files that stand in the folder itself? Not where one of its tests is turned round or only one of several. */
export function onlyTopFiles(args) {
  const value = (name) => args.flatMap((w, i) => (w === name ? [args[i + 1] ?? ""] : []));
  const [depth, type] = [value("-maxdepth"), value("-type")];
  return depth.length === 1 && /^[01]$/.test(depth[0]) && type.length === 1 && type[0] === "f" && !args.some((w) => /^(?:\\?!|-not|-o|-or|,|\\?[()])/.test(w));
}
/** Does this program delete, move or empty the file it is given? */
const takesAway = (program) => REMOVE.has(program) || MOVE.has(program) || program === "truncate";
/** Does a simple command do that, or write, to one of the words that `handed` finds? */
export function takesHanded(words, handed) {
  const { args, written } = argumentsOf(words);
  return written.some((w) => handed.test(w ?? "")) || (takesAway(programName(words[0])) && args.some((w) => handed.test(w)));
}
/** The same for a command that gets its files from `find` or a pipe, also in the text of a shell: `sh -c 'rm "$1"' _ {}`. */
export function changesHanded(words) {
  const program = programName(words[0]);
  if (!POSIX_SHELL_RE.test(program)) return takesAway(program);
  const text = textForShell(words, "");
  const names = [...text.matchAll(/\bfor[ \t]+(\w+)/g)].map((m) => m[1]);
  const handed = new RegExp(String.raw`^(?:\$\{?(?:${["[@*\\d]", ...names].join("|")})\}?|\{?\})$`);
  return segmentsOf(text).some((step) => readingsOf(step).flat(2).some((inner) => takesHanded(inner, handed)));
}
/**
 * A whole command that hands a list of `find` to a program which only shows its help or its version: `find . | xargs rm --help`.
 * The option stands first, so the program ends before it looks at a name. Only these forms, written out to their end: a `find`
 * of plain tests, one bar, `xargs` with `-0` or nothing, and `rm` or `mv` with the one option. With a word more, another option
 * of `xargs`, a path before a name, an assignment or a second command it is judged as any other.
 */
const SHOWS_ONLY_RE = /^[ \t]*find(?:[ \t]+(?:!|-(?:name|iname|path|type|mindepth|maxdepth|mtime|not|print0?)|[-+]\d+|[\w./][\w./-]*|'[\w.*/][\w.*/-]*'|"[\w.*/][\w.*/-]*"))*[ \t]*\|[ \t]*xargs(?:[ \t]+-0)?[ \t]+(?:rm|mv)[ \t]+--(?:help|version)[ \t]*$/;
export const showsOnly = (command) => command.length < 1000 && SHOWS_ONLY_RE.test(command);
/** A path test of `find` that every file in the folder passes, once the folder itself is taken out. */
const EVERY_PATH_RE = /^[*.\\/?]*$/;
const STATE_PATH_RE = /(?:^|[*\/])\.dodd(?=\/|$)/g;
/** Does a pattern of `find` match this name or path? Its `*` also takes a slash and a dot at the start. */
function findMatches(pattern, text) {
  if (pattern.length > 200) return false;
  const parts = pattern.replace(/\\([^])/g, "$1").split(/\*+/);
  const at = (part, from) => {
    for (let i = from; i + part.length <= text.length; i++) if ([...part].every((c, j) => c === "?" || c === text[i + j])) return i;
    return -1;
  };
  if (parts.length === 1) return parts[0].length === text.length && at(parts[0], 0) === 0;
  let i = 0;
  for (const [n, part] of parts.entries()) {
    const last = n === parts.length - 1;
    const found = last ? at(part, Math.max(i, text.length - part.length)) : at(part, i);
    if (found < 0 || (n === 0 && found > 0)) return false;
    i = found + part.length;
  }
  return true;
}
/** A pattern of `find` as one of `findMatches`: { glob, all }, `all`: it finds every match, not only some. Null where that can't say it. */
function asPattern(test, pattern) {
  if (!/regex$/.test(test)) return /[[\]]/.test(pattern) ? null : { glob: pattern, all: true };
  // In a regex only `.*` is a wildcard. Another `*` repeats what stands before it: once is a match, more can't be said here.
  const known = /\\([.\/-])|\.\*|\.|\*/g;
  if (/[[\]\\+?(){}|^$]/.test(pattern.replace(known, ""))) return null;
  let all = true;
  const glob = pattern.replace(known, (m, c) => {
    if (m === "*") all = false;
    return c ?? { ".": "?", ".*": "*", "*": "" }[m];
  });
  return { glob, all };
}
/** What a program behind `-exec` takes of what it is handed: "" for nothing, "files", or "folders" for those too, with all they hold. */
function runTakes(run) {
  if (!changesHanded(run)) return "";
  const program = programName(run[0]);
  const emptied = program === "rm" && !run.some((arg) => /^-(?:[a-zA-Z]*[rR]|-recursive)/.test(arg));
  return emptied || /^(?:rmdir|unlink|truncate|shred)$/.test(program) ? "files" : "folders";
}
/**
 * Does a `find` take these entries? Every test is asked for each of them: 1 is yes, 0 is no, and one half "can't be said here" (an age, a
 * size). `entries`: [path below the start folder, "d" or "f"], a folder before what it holds. An action takes a folder only with all
 * that it holds. Gives { files, folders }: how sure it is that one of them is taken.
 */
function findTakes(tests, from, entries, late, runs) {
  const taken = { files: 0, folders: 0 };
  const numbers = (name) => tests.flatMap((w, at) => (w === name ? [Number(tests[at + 1])] : []));
  const [least, most] = [Math.min(...numbers("-mindepth"), Infinity), Math.max(...numbers("-maxdepth"), -1)];
  for (const dir of from) {
    const pruned = [];
    for (const [rel, kind] of entries) {
      const depth = rel ? rel.split("/").length : 0;
      if ((Number.isFinite(least) && depth < least) || (most >= 0 && depth > most)) continue;
      const full = rel ? `${dir.replace(/\/+$/, "")}/${rel}` : dir;
      const open = Math.min(1, ...pruned.filter(([above]) => rel.startsWith(`${above}/`)).map(([, sure]) => 1 - sure));
      if (!open) continue;
      let i = 0;
      const one = (reach, depth) => {
        const w = tests[i++];
        if (/^(?:\\?!|-not)$/.test(w)) return i < tests.length ? 1 - one(reach, depth) : 0.5;
        if (/^\\?\($/.test(w)) {
          if (depth >= GROUPS_MAX) throw new RangeError("groups");
          const it = list(reach, depth + 1);
          i++;
          return it;
        }
        if (/^-(?:i?(?:name|path|wholename|regex))$/.test(w)) {
          const asked = asPattern(w, String(tests[i++] ?? ""));
          if (!asked) return 0.5;
          const { glob, all } = asked;
          const text = /name$/.test(w) && !/whole/.test(w) ? full.replace(/(?<=.)\/+$/, "").replace(/^.*\/(?=.)/, "") : full;
          const found = /^-i/.test(w) ? findMatches(glob.toLowerCase(), text.toLowerCase()) : findMatches(glob, text);
          return found ? 1 : all ? 0 : 0.5;
        }
        if (w === "-type") return Number(String(tests[i++] ?? "").split(",").includes(kind));
        if (w === "-false") return 0;
        if (w === "-prune") {
          if (!late && kind === "d" && reach) pruned.push([rel, reach]);
          return 1;
        }
        if (w === "-delete") {
          if (kind === "f") taken.files = Math.max(taken.files, reach);
          return 1;
        }
        if (/^-(?:exec|execdir|ok|okdir)$/.test(w)) {
          const start = i;
          while (i < tests.length && !/^(?:\+|\\?;|\\)$/.test(tests[i])) i++;
          i++;
          if (!runs.has(start)) runs.set(start, runTakes(fromProgram(tests.slice(start, i - 1))));
          const takes = runs.get(start);
          if (takes && kind === "f") taken.files = Math.max(taken.files, reach);
          else if (takes === "folders") taken.folders = Math.max(taken.folders, reach);
          return tests[i - 1] === "+" ? 1 : 0.5;
        }
        // The value of a test, or a test that says the same about every file.
        return !/^-[A-Za-z]/.test(w) || /^-(?:true|print\w*|fprint\w*|ls|fls|depth|d|maxdepth|mindepth|mount|xdev|x|follow|daystart|regextype|warn|nowarn|noleaf|ignore_readdir_race|noignore_readdir_race)$/.test(w) ? 1 : 0.5;
      };
      const all = (reach, depth) => {
        let it = 1;
        while (i < tests.length && !/^(?:-o|-or|,|\\?\))$/.test(tests[i])) {
          if (/^-a(?:nd)?$/.test(tests[i])) i++;
          else it = Math.min(it, one(Math.min(reach, it), depth));
        }
        return it;
      };
      const list = (reach, depth) => {
        let it = all(reach, depth);
        while (/^(?:-o|-or|,)$/.test(tests[i] ?? "")) it = tests[i++] === "," ? all(reach, depth) : Math.max(it, all(Math.min(reach, 1 - it), depth));
        return it;
      };
      for (; i < tests.length; i++) list(open, 0);
    }
  }
  return taken;
}
/** Folders and files as they stand in a state folder, or in any other; the last ones have names that no test asks for. */
const inFolder = (name) => [[name, "d"], [`${name}/decisions`, "d"], [`${name}/decisions/a.md`, "f"], [`${name}/state.json`, "f"], [`${name}/~0`, "d"], [`${name}/~0/~1`, "f"], [`${name}/~2`, "f"]];
/**
 * Does a `find` leave out .dodd by its name? { state, spared, only, deeper }. `state`: what it takes there; `spared`: nothing, but the same
 * in a folder with another name; `only`: the one folder that it surely takes, "." for the start folder itself; `deeper`: it takes a folder that could hold a workspace, or the .dodd in it;
 * `named`: any file of a .dodd is taken, and none of a folder with another name, so .dodd is what it asks for.
 */
function findSpares(tests, from, late) {
  const gone = late || tests.includes("-delete");
  // What each -exec does, worked out once.
  const runs = new Map();
  // The start folder itself, which `-mindepth 1` leaves out.
  const whole = findTakes(tests, from, [["", "d"]], gone, runs).folders;
  const state = findTakes(tests, from, inFolder(".dodd"), gone, runs);
  const other = findTakes(tests, from, inFolder("other"), gone, runs);
  const below = findTakes(tests, from, [["other", "d"], ...inFolder("other/.dodd")], gone, runs);
  state.folders = Math.max(state.folders, whole);
  const none = !state.files && !state.folders;
  // Without state.json: a test can ask for one file, and that says which.
  const any = findTakes(tests, from, inFolder(".dodd").filter(([rel]) => rel !== ".dodd/state.json"), gone, runs);
  const named = (any.files === 1 || state.folders === 1) && !whole && !other.files && !other.folders;
  return { state, named, spared: none && (other.files > 0 || other.folders > 0), only: state.folders === 1 && other.folders < 1 ? (whole === 1 ? "." : ".dodd") : "", deeper: below.files > 0 || below.folders > 0 };
}
/** Groups inside each other that are read; what is deeper says nothing. */
const GROUPS_MAX = 40;
/**
 * What the tests of a `find` say about the files that it deletes, moves or empties: { changes, any, names }. `changes`: it does
 * that at all; `any`: a file gets there without a test that says which one, so any file can be one; `whole`: .dodd
 * itself or a file in it can be one. An age or a size says nothing, and a test that is turned round neither, unless it leaves out .dodd itself; `names`: all of them.
 */
function findMeans(tests, from) {
  const names = [];
  let i = 0;
  let [changes, any, held, spared, around, acts] = [false, false, false, false, false, 0];
  /** A pruned name leaves .dodd out, and a folder is handed on, which could hold it. */
  let [heldByName, folders] = [false, false];
  let [heldByPath, sparedByName, unsure] = [false, false, false];
  const dropped = [];
  // Only what stands in the folder itself is taken, and not the folder: there the name says it.
  const flat = tests.some((w, at) => w === "-maxdepth" && tests[at + 1] === "1") && tests.some((w, at) => w === "-mindepth" && tests[at + 1] === "1");
  // With `-depth`, wherever it stands, a folder comes after what it holds, so a prune leaves nothing out.
  // A `-d` behind `-exec` belongs to the program there.
  let runs = false;
  const late = tests.some((w) => {
    runs = runs ? !/^(?:\+|\\?;|\\)$/.test(w) : /^-(?:exec|execdir|ok|okdir)$/.test(w);
    return !runs && /^-d(?:epth)?$/.test(w);
  });
  const value = () => String(tests[i++] ?? "");
  const act = (told, files) => {
    changes = true;
    acts++;
    folders ||= !files;
    any ||= !told;
  };
  /** One after the other up to an "or" or the end of the group: does any of them say which files? */
  const chain = (told, depth, onlyFiles = false) => {
    let says = false;
    let files = onlyFiles;
    // Hidden files are left out: that says enough where no folder is taken with all it holds.
    let shown = false;
    let not = false;
    let pruned = false;
    // A prune counts where its name or path is all that is asked: another test beside it can let .dodd through.
    let [asked, plain] = [0, true];
    if (depth === 0) heldByPath = heldByName = false;
    const [namesBefore, actsBefore] = [names.length, acts];
    while (i < tests.length && !/^(?:-o|-or|,|\\?\))$/.test(tests[i])) {
      const w = tests[i++];
      if (/^(?:\\?!|-not)$/.test(w)) {
        not = !not;
        plain = false;
        continue;
      }
      if (/^\\?\($|^-i?(?:name|path|wholename|regex)$/.test(w)) asked++;
      else if (!/^-(?:prune|type|maxdepth|mindepth)$/.test(w) || (w === "-type" && tests[i] !== "d") || (w === "-mindepth" && Number(tests[i]) > 1)) plain = false;
      let one = false;
      if (/^\\?\($/.test(w)) {
        if (depth < GROUPS_MAX) one = list(told || says, depth + 1, files);
        i++;
        if (not && held) spared = true;
      } else if (/^-i?name$/.test(w)) {
        const name = value();
        // A name that is turned round is one that stays.
        const state = findMatches(name, ".dodd");
        if (!not) names.push(name);
        else if (state) {
          if (flat) says = around = true;
          // It counts again where something is taken that no test says.
          dropped.push(name);
        }
        heldByName ||= !not && state;
        one = true;
      } else if (/^-i?(?:path|wholename|regex)$/.test(w)) {
        const path = value();
        const own = from.find((dir) => path.startsWith(`${dir}/`)) ?? "";
        one = !EVERY_PATH_RE.test(path.slice(own.length).replace(STATE_PATH_RE, ""));
        if (/(?:^|[*\/])\.dodd(?:\/\**)?$/.test(path)) {
          held = heldByPath = true;
          if (not) spared = true;
        }
        // `! -path '*/.*'` leaves out all that is hidden.
        if (not && /path|wholename/.test(w) && from.every((dir) => ["/.dodd/a", "/.dodd/a/b.c"].every((p) => findMatches(path, dir.replace(/\/+$/, "") + p)))) shown = true;
      } else if (w === "-empty") one = true;
      else if (w === "-type") files ||= value() === "f" && !not;
      else if (w === "-prune") {
        pruned = true;
        if (plain && asked === 1 && !unsure && !late && acts === 0) {
          spared ||= heldByPath;
          sparedByName ||= heldByName;
        }
      }
      else if (w === "-delete") act(told || says || shown, false);
      else if (/^-(?:exec|execdir|ok|okdir)$/.test(w)) {
        const start = i;
        while (i < tests.length && !/^(?:\+|\\?;|\\)$/.test(tests[i])) i++;
        const run = fromProgram(tests.slice(start, i));
        // `rm {}.bak` takes a file beside the one that was found.
        const beside = REMOVE.has(programName(run[0])) && run.some((arg) => arg.includes("}")) && run.every((arg) => !arg.includes("}") || /^\{?\}\.\w+$/.test(arg));
        if (!beside && changesHanded(run)) act(told || says || (shown && files), files);
        i++;
      }
      says ||= one && !not;
      not = false;
    }
    if (depth && (!plain || asked !== 1)) unsure = true;
    // What is only pruned here isn't taken.
    if (pruned && depth === 0 && acts === actsBefore) dropped.push(...names.splice(namesBefore));
    return says;
  };
  /** Alternatives: together they only say which files when each one does. */
  const list = (told, depth, files) => {
    let each = chain(told, depth, files);
    while (/^(?:-o|-or|,)$/.test(tests[i] ?? "")) {
      i++;
      each = chain(told, depth, files) && each;
    }
    return each;
  };
  for (; i < tests.length; i++) list(false, 0);
  const state = dropped.filter((name) => findMatches(name, ".dodd"));
  // `-delete` takes a folder last, and then `-prune` keeps nothing out.
  spared ||= sparedByName && !folders;
  if (any && tests.includes("-delete")) names.push(...state);
  let whole = false;
  if (!changes || from.some((dir) => /\.dodd\b/.test(dir))) {
    if (any) names.push(...state);
    return { changes, any, names, around, whole };
  }
  let it = null;
  try { it = findSpares(tests, from, late); } catch { /* too many groups: what was read above has to do */ }
  if (it?.spared) {
    // It is asked for .dodd itself, so a name in the tests is one that stays.
    const wide = any && it.deeper;
    any = false;
    return { changes, any, wide, names: names.filter((name) => !findMatches(name, ".dodd")), around, whole };
  }
  if (it && (it.state.files || it.state.folders)) {
    whole = true;
    if (it.only || it.named) names.push(it.only || ".dodd");
  } else any &&= !spared;
  if (any) names.push(...state);
  // It asks for .dodd and goes deeper: the one of a workspace below counts too.
  return { changes, any, wide: Boolean(it?.named && it.deeper), names, around, whole };
}
/** What a `find` hands to a loop or to the next program, judged as if it ran `run` on that itself: [word, how]. */
export function findHands(words, run = ["rm"]) {
  const takes = ["-exec", ...run, "{}", "+"];
  const tests = words.map((w) => (/^-print0?$/.test(w) ? takes : [w])).flat();
  if (tests.length === words.length) {
    // Without an action `find` lists what any of its alternatives finds, not only the last one.
    const first = tests.findIndex((w, at) => at > 0 && /^(?:-(?![HLP]$)|\\?[(!])/.test(w));
    if (first > 0 && tests.some((w) => /^(?:-o|-or|,)$/.test(w)) && !tests.some((w) => /^-(?:exec|execdir|ok|okdir|delete|f?ls|f?printf|fprint0?|quit)$/.test(w))) tests.splice(first, tests.length, "(", ...tests.slice(first), ")");
    tests.push(...takes);
  }
  const found = writtenWords(tests);
  return found.map((w) => [w.word, /[*?[]/.test(w.word) ? "write" : w.how]);
}
/** What stands behind `>&` when it names no file. */
const DUP_RE = /^(?:\d+-?|-)(?![\w./\\$~-])/;
/** The arguments of a simple command, and the files its redirects write. */
export function argumentsOf(words) {
  const args = [];
  const written = [];
  for (let i = 1; i < words.length; i++) {
    const m = /^(?:\d|&|\*|\{\w+\})?>{1,2}\|?(.*)$/.exec(words[i]);
    // `>&2` and `>& 2` are no files, `>& a` and `>&a` are. What closes a group can stand behind it: `(a 2>&1)`.
    if (m?.[1] === "&" && DUP_RE.test(words[i + 1] ?? "")) i++;
    // The word behind `>&` counts as an argument too: not every shell takes it as a file.
    else if (m?.[1] === "&") {
      if (words[i + 1]) written.push(words[i + 1]);
    } else if (m && !(m[1][0] === "&" && DUP_RE.test(m[1].slice(1)))) written.push(m[1].replace(/^&/, "") || words[++i]);
    else if (/^(?:\d|\{\w+\})?<{1,3}-?$/.test(words[i])) i++;
    else if (!m && !/^(?:\d|\{\w+\})?<{1,3}/.test(words[i])) args.push(words[i]);
  }
  return { args, written };
}

/**
 * The words of a simple command (commandWords) that it writes: [{ word, how, into }]. `into`: the word is a source's name
 * in the folder it is copied to. `how`: "gone" (deleted or moved away),
 * "over" (a whole folder is written over it), "top" (files that stand in the folder itself are deleted) or "write" (a file or folder is written there).
 */
export function writtenWords(words) {
  const out = [];
  const add = (how, list, into = false) => list.forEach((word) => word && out.push({ word: /[({]/.test(word) ? word : word.replace(/(?<=.)[)}]+$/, ""), how, into }));
  const { args, written } = argumentsOf(words);
  add("write", written);
  const program = programName(words[0]);
  // cmd's own programs have options with a slash.
  const isOption = (w) => /^-./.test(w) || (/^(?:rmdir|rd|del|erase|copy|xcopy|robocopy|move|mklink|md|mkdir)$/.test(program) && /^\/{1,2}\w+(?::\S*)?$/.test(w));
  const has = (re) => args.some((w) => re.test(w));
  const after = (re) => {
    const at = args.findIndex((w) => re.test(w));
    return at < 0 ? "" : args[at + 1] ?? "";
  };
  let plain = args.filter((w) => !isOption(w));
  /** Where a copy or a move puts things: the option that names it, else the last word. The rest are its sources. */
  const target = () => {
    const glued = args.map((w) => /^--target-directory=(.*)$/.exec(w)?.[1]).find(Boolean);
    const named = glued || after(/^(?:-t|--target-directory|-destination)$/i);
    if (glued) return glued;
    if (named) {
      plain.splice(plain.lastIndexOf(named), 1);
      return named;
    }
    return program === "robocopy" ? plain.splice(1, 1)[0] : plain.length > 1 ? plain.pop() : "";
  };
  /** Each source under its own name in `to`; what stands for the content of a folder goes over `to` itself. */
  const put = (to, how) => {
    add("write", [to]);
    if (!to || has(/^(?:-T|--no-target-directory)$/)) return add(how, [to]);
    for (const from of plain) {
      const content = /(?:^|[\\/])(?:\.{1,2}|\*)$/.test(from) || /^(?:robocopy|xcopy)$/.test(program) || (program === "rsync" && /[\\/]$/.test(from));
      const name = from.replace(/[\\/]+$/, "").replace(/^[^]*[\\/]/, "");
      add(how, [content ? to : `${to.replace(/[\\/]+$/, "") || to}/${name}`], !content);
    }
  };
  if (REMOVE.has(program)) add("gone", plain);
  else if (MOVE.has(program)) {
    const to = target();
    add("gone", plain);
    put(to, "write");
  } else if (COPY.has(program)) {
    const all = /^(?:rsync|robocopy|xcopy)$/.test(program) || has(/^-(?:\w*[rRa]\w*|-recursive|-archive)$|^-rec/i) || has(/^\/{1,2}[se]$/i);
    const to = target();
    // What a mirror doesn't find in its source is deleted at the target.
    if (has(/^--del(?:ete(?:-\w+)*)?$|^\/{1,2}(?:mir|purge)$/i)) add("gone", [to]);
    if (has(/^--remove-source-files$|^\/{1,2}(?:mov|move)$/i)) add("gone", plain);
    put(to, all ? "over" : "write");
  } else if (WRITE.has(program) || program === "mkdir" || program === "md") add("write", plain);
  else if (program === "mklink") add("write", plain.slice(0, 1));
  else if (program === "dd") add("write", args.map((w) => /^of=(.*)$/.exec(w)?.[1]));
  else if (program === "patch") add("write", has(/^--dry-run$/) ? [] : [after(/^(?:-d|--directory|-o|--output)$/), ...args.map((w) => /^--(?:directory|output)=(.+)$/.exec(w)?.[1]), plain[0] ?? "."]);
  else if ((program === "sed" || program === "perl") && has(/^-(?:\w*i|-in-place)/)) {
    // What sed or perl is told to do is no file: the word behind -e, else sed's first one.
    const told = args.flatMap((w, i) => (/^(?:-\w*e|--expression)$/.test(w) ? [i + 1] : []));
    if (!told.length && program === "sed" && !has(/^(?:-\w*f|--file(?:=.*)?|--expression=.*)$/)) told.push(args.findIndex((w) => w && !/^-/.test(w)));
    const files = args.filter((w, i) => !told.includes(i) && !/^-/.test(w));
    add("write", files.length ? files : plain);
  }
  else if (program === "find") {
    const first = args.findIndex((w) => /^(?:-(?![HLP]$)|\\?[(!])/.test(w));
    const from = args.slice(0, Math.max(first, 0)).filter((w) => !/^-[HLP]$/.test(w));
    if (!from.length) from.push(".");
    const { changes, any, names, around, whole, wide } = first < 0 ? {} : findMeans(args.slice(first), from);
    if (changes) {
      add("gone", names.flatMap((name) => from.map((dir) => `${dir}/${name}`)));
      // Only the files that stand in the folder itself, not what its folders hold.
      if (any) add(!whole && (onlyTopFiles(args) || (has(/^-maxdepth$/) && !args.some((w) => AGED_RE.test(w)))) ? "top" : "gone", from);
      else if (wide || !names.length) add(wide || around ? "around" : "write", from);
    }
  } else if (program === "tar" || program === "bsdtar") {
    const file = after(/^-?\w*f$/);
    plain = plain.filter((w, i) => w !== file && !(i === 0 && w === args[0]));
    if (args.some((w, i) => /^--(?:extract|get)$/.test(w) || (i === 0 ? /^-?\w*x/ : /^-\w*x/).test(w))) {
      const dir = after(/^(?:-C|--directory)$/);
      add("over", [dir, ...plain.filter((w) => w !== dir).map((w) => `${dir || "."}/${w}`)]);
    } else if (has(/^--remove-files$/)) add("gone", plain);
  } else if (program === "zip") {
    if (has(/^(?:-\w*m\w*|--move)$/)) add("gone", plain.slice(1));
  } else if (program === "unzip") add("over", [after(/^-d$/)]);
  else if (program === "expand-archive") add("over", [after(/^-destinationpath$/i) || plain[1]]);
  return out;
}

// ---------------------------------------------------------------------------
// What a command only names
// ---------------------------------------------------------------------------

/** Programs that only read what they name, and words of the shell itself. */
const READS = new Set([
  "ls", "dir", "cat", "type", "more", "less", "head", "tail", "tac", "nl", "grep", "egrep", "fgrep", "rg", "ag", "findstr", "wc", "stat", "file", "sort", "uniq", "diff", "cmp", "comm", "jq", "yq", "cut", "tr", "awk", "gawk", "sed", "perl", "od", "xxd", "hexdump", "strings",
  "sha1sum", "sha256sum", "md5sum", "cksum", "du", "df", "tree", "realpath", "readlink", "dirname", "basename", "test", "[", "[[", "cd", "pushd", "popd", "pwd", "echo", "printf", "which", "whereis", "column", "paste", "fold", "base64", "gzip", "zcat", "bat", "code", "explorer", "open", "start",
  "for", "foreach", "select", "case", "in", "export", "set", "unset", "local", "declare", "typeset", "readonly", "read", "mapfile", "return", "exit", "shift", "true", "false", ":", "done", "fi", "esac", "alias", "wait", "sleep", "switch", "param",
  "gc", "gci", "gi", "sls", "sl", "chdir", "select-string", "convertfrom-json", "convertto-json", "write-output", "write-host", "out-null", "out-string", "%", "?", "foreach-object", "where-object", "set-location", "push-location", "pop-location", "start-sleep",
  "shasum", "sha512sum", "b2sum", "shellcheck", "yamllint", "actionlint", "tokei", "cloc", "gitleaks", "lsof", "fd", "eza", "ncdu", "mypy", "ruff", "jsonlint", "markdownlint", "markdownlint-cli2",
  "dodd", "wt", "gh", "scp", "ssh", "7z", "compress-archive", "claude", "codex", "cygpath", "wslpath", "tsc", "eslint", "vitest", "docker", "start-process", "date", "ps", "tasklist", "wmic", "schtasks",
]);
/** The options with which such a program writes what it names. */
const WRITES_WITH = {
  yq: /^(?:-\w*i\w*|--inplace)$/,
  eslint: /^--fix$/,
  markdownlint: /^--fix$/,
  "markdownlint-cli2": /^--fix$/,
  jsonlint: /^(?:-i|--in-place)$/,
  awk: /^inplace$/,
  gawk: /^inplace$/,
  fd: /^(?:-[xX]|--exec(?:-batch)?)$/,
  ruff: /^(?:--fix(?:-only)?|format|clean|--add-noqa(?:=.*)?)$/,
};
/** The options with which such a program writes one file and reads the rest, as `-o x`, `-ox` or `--output=x`. */
const WRITES_TO = {
  sort: /^(?:-o|--output)$/,
  ruff: /^(?:-o|--output-file)$/,
  mypy: /^--(?:junit-xml|[\w-]+-report)$/,
};
/** Does this program only read here? */
function onlyReads(program, args) {
  if (program === "prettier") return args.some((w) => /^(?:-c|--check|-l|--list-different)$/.test(w)) && !args.some((w) => /^(?:-w|--write)$/.test(w));
  if (program === "gzip") return args.some((w) => /^(?:-\w*[clt]\w*|--stdout|--list|--test)$/.test(w));
  return (READS.has(program) || READS_RE.test(program)) && !(Object.hasOwn(WRITES_WITH, program) && args.some((w) => WRITES_WITH[program].test(w)));
}
const READS_RE = /^(?:get|test|select|measure|format|join|resolve|split|compare|group|sort)-\w+$/;
/** The programs of git that change no file of a folder they name. */
const GIT_READS = new Set("log show diff status grep blame ls-files ls-tree ls-remote rev-parse rev-list cat-file check-ignore check-attr describe shortlog name-rev for-each-ref merge-base hash-object fetch remote branch config tag worktree add commit push archive bundle clone init version help count-objects reflog var diff-tree diff-index".split(" "));
const GIT_VALUE_RE = /^(?:-C|-c|--git-dir|--work-tree|--namespace)$/;
const RUNNERS = new Set(["node", "tsx", "deno", "bun", "python", "python3", "py", "ruby", "php", "java", "npm", "pnpm", "yarn", "uv", "make", "playwright", ...["ba", "z", "da", "k", "a", ""].map((s) => `${s}sh`), "powershell", "pwsh", "source", "."]);

/** The git command of a simple command: { sub, args, dir } (`dir`: its -C, or ""). */
function gitOf(words) {
  let i = 1;
  let dir = "";
  for (; /^-/.test(words[i] ?? ""); i++) {
    if (words[i] === "-C") dir = words[i + 1] ?? "";
    if (GIT_VALUE_RE.test(words[i])) i++;
  }
  return { sub: String(words[i] ?? "").toLowerCase(), args: words.slice(i + 1), dir };
}

/** The functions of a command that run what they are given: `g() { echo "$1"; shift; "$@" | head; }`. */
export const passesOn = (text) => new Set(text.includes('"$@"') ? [...text.matchAll(/(?<![\w-])([\w-]+)[ \t]*\(\)[ \t\n]*\{[^{}]*"\$@"/g)].map((m) => m[1]) : []);
/** The words of a step whose program is such a function, from the program it runs on; the words themselves for others. */
export function behindFunction(words, functions) {
  if (!functions.has(words[0])) return words;
  const at = words.findIndex((w, i) => i > 0 && (READS.has(programName(w)) || KNOWN.has(programName(w)) || programName(w) === "git" || RUNS_RE.test(w)));
  return at > 0 ? words.slice(at) : words;
}

/** A program that runs a script, where it stands behind another one: `$RECORD run -- node x`. */
const RUNS_RE = /^(?:node|tsx|deno|bun|python3?|py|npm|pnpm|yarn|(?:ba|z)?sh|pwsh|powershell)(?:\.exe)?$/;

/**
 * The words with which a simple command names a path although it isn't known what it does there; the folder it works in
 * is ".". [] for a program that only reads, for one whose written paths are known (writtenWords), and for a script that
 * is run: what a script does is not read here.
 */
export function namedWords(words) {
  const program = programName(words[0]);
  const { args } = argumentsOf(words);
  if (onlyReads(program, args)) {
    const option = Object.hasOwn(WRITES_TO, program) ? WRITES_TO[program] : null;
    return !option ? [] : args.flatMap((w, i) => {
      if (option.test(w)) return [args[i + 1]];
      const [, name, value] = /^(--[\w-]+=|-\w)(.+)$/.exec(w) ?? [];
      return name && option.test(name.replace("=", "")) ? [value] : [];
    }).filter(Boolean);
  }
  if (KNOWN.has(program)) return [];
  if (program === "git") {
    const { sub, args: rest, dir } = gitOf(words);
    if (!sub || GIT_READS.has(sub) || (sub === "rm" && rest.includes("--cached")) || (sub === "stash" && /^(?:list|show)$/.test(rest[0] ?? ""))) return [];
    if (sub === "rm" || sub === "mv") return rest.filter((w) => !/^-/.test(w)).map((w) => (dir ? `${dir}/${w}` : w));
    if (sub !== "apply" && sub !== "am") return [];
    const at = onlyShows(rest) ? -1 : rest.findIndex((w) => /^--directory(?:=|$)/.test(w));
    const into = at < 0 ? "" : rest[at].split("=")[1] ?? rest[at + 1];
    return [dir || ".", ...(into ? [dir ? `${dir}/${into}` : into] : [])];
  }
  // A program given by its path is a script too, unless it is one of the system's.
  if (RUNNERS.has(program) || (/[\\/]/.test(words[0]) && !/^\/(?:usr\/)?(?:local\/)?s?bin\//.test(words[0])) || !/^[\w.+$-]+$/.test(program)) return [];
  if (program === "fsutil" && args.some((w) => /^query/i.test(w))) return [];
  const runs = args.findIndex((w, i) => RUNS_RE.test(w) && (args[i - 1] === "--" || /^\$/.test(program)));
  return (runs < 0 ? args : args.slice(0, runs)).flatMap((w) => {
    const value = /^-{0,2}[\w-]+[=:](.+)$/.exec(w)?.[1];
    return value ? [w, value] : [w];
  }).filter((w) => !/\n|:\/\//.test(w));
}
