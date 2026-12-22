// Linear-time text handling for spots that used backtracking regexes on text from any writer.
// Each function returns what the pattern named in its comment returned, found in one pass over
// the text. linear-text.selftest.mjs compares each with a reference pattern on random and edge
// input, and checks that the cost scales linearly.

const isLineTerminator = (c) => c === 10 || c === 13 || c === 0x2028 || c === 0x2029;
const WHITESPACE = /\s/;
const isSpace = (text, i) => WHITESPACE.test(text[i]);

/** The lines of text that end in "\n", each with its "\n": text.match(/[^\n]*\n/g) ?? [] */
export function newlineTerminatedLines(text) {
  const lines = [];
  let from = 0;
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", from)) {
    lines.push(text.slice(from, i + 1));
    from = i + 1;
  }
  return lines;
}

/** text.replace(/\s+#.*$/, ""): a blank, then "#", then the rest of a text with no line break. */
export function stripTrailingComment(text) {
  let lastBreak = -1;
  for (let i = text.length - 1; i >= 0; i--) {
    if (isLineTerminator(text.charCodeAt(i))) { lastBreak = i; break; }
  }
  for (let k = text.indexOf("#", lastBreak + 1); k !== -1; k = text.indexOf("#", k + 1)) {
    if (k === 0 || !isSpace(text, k - 1)) continue;
    let start = k - 1;
    while (start > 0 && isSpace(text, start - 1)) start--;
    return text.slice(0, start);
  }
  return text;
}

const LOCAL = /[A-Za-z0-9._%+-]/;
const DOMAIN = /[A-Za-z0-9.-]/;
const LETTER = /[A-Za-z]/;

/**
 * text.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, replace): an address is the run of
 * local characters before an "@" and the domain run after it, up to its last "." that is followed
 * by two or more letters. Each run is read once, so the cost is linear however many "@" or "-" a
 * text repeats.
 */
export function replaceEmails(text, replace) {
  const n = text.length;
  let out = "";
  let last = 0;
  let pos = 0;
  let at = text.indexOf("@");
  while (at !== -1) {
    let start = at;
    while (start > pos && LOCAL.test(text[start - 1])) start--;
    let end = -1;
    if (start < at) {
      let stop = at + 1;
      while (stop < n && DOMAIN.test(text[stop])) stop++;
      let letters = 0; // the run of letters that begins right after dot
      for (let dot = stop - 1; dot >= at + 2; dot--) {
        if (text[dot] === "." && letters >= 2) { end = dot + 1 + letters; break; }
        letters = LETTER.test(text[dot]) ? letters + 1 : 0;
      }
    }
    if (end === -1) {
      at = text.indexOf("@", at + 1);
      continue;
    }
    out += text.slice(last, start) + replace(text.slice(start, end));
    last = pos = end;
    at = text.indexOf("@", end);
  }
  return last === 0 ? text : out + text.slice(last);
}

/**
 * The value on a `key:` line, as the multiline pattern `^key:\s*(.+?)\s*$` gives it (with
 * `quotes`, `^key:\s*["']?(.+?)["']?\s*$`), or undefined: the blanks after the colon, then the
 * shortest run of characters on the line after which only an optional quote and blanks remain.
 * The line starts and ends at any of \n, \r, U+2028 and U+2029, as `^`, `$` and `.` do.
 */
export function lineValueAfterKey(text, key, quotes = false) {
  const n = text.length;
  const head = `${key}:`;
  const isQuote = (c) => c === '"' || c === "'";
  for (let p = text.indexOf(head); p !== -1; p = text.indexOf(head, p + 1)) {
    if (p > 0 && !isLineTerminator(text.charCodeAt(p - 1))) continue;
    const from = p + head.length;
    let blanks = from;
    while (blanks < n && isSpace(text, blanks)) blanks++;
    // `\s*` takes every blank; if no character is left on the line it gives blanks back.
    for (let s = blanks; s >= from; s--) {
      for (const first of s === blanks && quotes && isQuote(text[s]) ? [s + 1, s] : [s]) {
        if (first >= n || isLineTerminator(text.charCodeAt(first))) continue;
        let lineEnd = first;
        while (lineEnd < n && !isLineTerminator(text.charCodeAt(lineEnd))) lineEnd++;
        let tail = lineEnd; // The blanks that end the line start here.
        while (tail > first && isSpace(text, tail - 1)) tail--;
        const end = quotes && tail - 1 >= first + 1 && isQuote(text[tail - 1]) ? tail - 1 : Math.max(tail, first + 1);
        return text.slice(first, end);
      }
    }
  }
  return undefined;
}

/**
 * Where the line after the one at `at` begins, or -1 when that line does not begin with a blank or
 * has no "\n" or "\r\n" at its end. A lone "\r", U+2028 and U+2029 end a line too, as they do for `.`.
 */
function afterIndentedLine(text, at) {
  if (text[at] !== " " && text[at] !== "\t") return -1;
  let end = at + 1;
  while (end < text.length && !isLineTerminator(text.charCodeAt(end))) end++;
  if (text[end] === "\r") end++;
  return text[end] === "\n" ? end + 1 : -1;
}

/**
 * The value of a key in the `instance:` block of a dodd.config.yaml, or undefined, without a YAML
 * parse: the lines after `instance:` that begin with a blank are read once each, with "\n" or
 * "\r\n" endings, up to the first `key:` whose value matches. `value` is a pattern whose group 1 is
 * the value. With acrossLines, an empty line may follow `instance:` and the value may stand on a
 * line below its key. On "\n" text it gives group 1 of, with S = \s* for acrossLines, else [ \t]*:
 *   /^instance:S\n(?:[ \t].*\n)*?[ \t]+key:S<value>/m
 */
export function instanceValue(text, key, value, { acrossLines = false } = {}) {
  const blanks = acrossLines ? "\\s*" : "[ \\t]*";
  const head = new RegExp(`^instance:${blanks}${acrossLines ? "" : "\\r?"}\\n`, "gm");
  const field = new RegExp(`[ \\t]+${key}:${blanks}(?:${value.source})`, "y");
  while (head.test(text)) {
    for (let at = head.lastIndex; at !== -1; at = afterIndentedLine(text, at)) {
      field.lastIndex = at;
      const m = field.exec(text);
      if (m) return m[1];
    }
  }
  return undefined;
}

/** /first.*second/.test(text), for two plain texts without a line break: does one line hold both, in this order? */
export function onOneLine(text, first, second) {
  for (const [line] of text.matchAll(/.+/g)) {
    const at = line.indexOf(first);
    if (at !== -1 && line.includes(second, at + first.length)) return true;
  }
  return false;
}
