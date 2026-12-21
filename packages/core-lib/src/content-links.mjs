import path from 'node:path';

// Inline links `](target)`, `](<target>)` and `](target "title")` are found by a scanner, not a
// regex: content from any writer is parsed here, and the old pattern re-scanned the same
// target run from every `](` inside it (quadratic on a long run of them). Each target run and
// each tail is now looked at once, so the cost is linear in the text. The matches are the same
// as the former `/(\]\()(<?)([^)\s>]+)(>?)((?:\s+"[^"]*")?\))/g`, which content-links.selftest.mjs
// keeps as a reference and checks against on random input.
const REFERENCE = /^(\s{0,3}\[[^\]\n]+\]:\s*)(<?)(\S+?)(>?)(?=\s|$)/gm;

/** Yield { t, e, end } for each inline link: the target is text.slice(t, e), the match ends at end. */
function* inlineLinks(text) {
  const n = text.length;
  const delimiter = /[)>\s]/g;
  const spaces = /\s+/y;
  let runFrom = -1; // The last target run: every position in [runFrom, runTo] ends at runTo.
  let runTo = -1;
  let tailAt = -1; // The closing part after a run that ends at tailAt, and where it ends (or -1).
  let tailEnd = -1;
  let tailGt = 0;
  const runEnd = (p) => {
    if (p >= runFrom && p <= runTo) return runTo;
    delimiter.lastIndex = p;
    const m = delimiter.exec(text);
    runFrom = p;
    runTo = m ? m.index : n;
    return runTo;
  };
  const closeAt = (j) => {
    if (text[j] === ')') return j + 1;
    spaces.lastIndex = j;
    const m = spaces.exec(text);
    if (!m) return -1;
    const q = j + m[0].length;
    if (text[q] !== '"') return -1;
    const k = text.indexOf('"', q + 1);
    return k !== -1 && text[k + 1] === ')' ? k + 2 : -1;
  };
  const tail = (e) => {
    if (e !== tailAt) {
      tailAt = e;
      tailGt = text[e] === '>' ? 1 : 0;
      tailEnd = closeAt(e + tailGt);
    }
    return tailEnd;
  };
  let pos = 0;
  while (pos < n) {
    const i = text.indexOf('](', pos);
    if (i === -1) return;
    const s = i + 2;
    let found;
    // With a "<" the target starts after it; if that fails the "<" is the target's first character.
    for (const t of text[s] === '<' ? [s + 1, s] : [s]) {
      const e = runEnd(t);
      if (e <= t) continue;
      const end = tail(e);
      if (end !== -1) { found = { t, e, end }; break; }
    }
    if (!found) { pos = i + 1; continue; }
    yield found;
    pos = found.end;
  }
}

/**
 * Targets of [[wiki links]] and [[target|label]] / [[target#heading]]: the same matches as
 * /\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g, found in one pass. A target run and the search for its
 * closing "]]" are each done once however many "[[" openers fall inside them.
 */
export function* wikiLinkTargets(text) {
  const n = text.length;
  const stop = /[\]|#]/g;
  let runFrom = -1; // The last target run: every position in [runFrom, runTo] ends at runTo.
  let runTo = -1;
  let closeFrom = -1; // The last search for "]": none lies in [closeFrom, closeTo).
  let closeTo = -1;
  const runEnd = (p) => {
    if (p >= runFrom && p <= runTo) return runTo;
    stop.lastIndex = p;
    const m = stop.exec(text);
    runFrom = p;
    runTo = m ? m.index : n;
    return runTo;
  };
  const firstClose = (p) => {
    if (p >= closeFrom && p <= closeTo) return closeTo;
    const k = text.indexOf(']', p);
    closeFrom = p;
    closeTo = k === -1 ? n : k;
    return closeTo;
  };
  let pos = 0;
  while (pos < n) {
    const i = text.indexOf('[[', pos);
    if (i === -1) return;
    const t = i + 2;
    const e = runEnd(t);
    if (e > t && e < n) {
      // A "]" ends the target at once; "|" or "#" starts a label that runs to the next "]".
      const k = text[e] === ']' ? e : firstClose(e);
      if (k < n && text[k + 1] === ']') {
        yield text.slice(t, e);
        pos = k + 2;
        continue;
      }
    }
    pos = i + 1;
  }
}

export function* markdownTargets(text) {
  for (const { t, e } of inlineLinks(text)) yield text.slice(t, e);
  for (const match of text.matchAll(REFERENCE)) yield match[3];
}

export function rewriteMarkdownTargets(text, rewrite) {
  let out = '';
  let last = 0;
  for (const { t, e } of inlineLinks(text)) {
    out += text.slice(last, t) + rewrite(text.slice(t, e));
    last = e;
  }
  return (out + text.slice(last))
    .replace(REFERENCE, (all, open, lt, target, gt) => open + lt + rewrite(target) + gt);
}

/** Resolve a local Markdown link relative to the file, retaining its suffix and spelling. */
export function relativeMarkdownTarget(target, from) {
  if (/^[a-z][\w+.-]*:/i.test(target) || target.startsWith('#') || target.startsWith('/')) return;
  const cut = target.search(/[#?]/);
  const file = cut === -1 ? target : target.slice(0, cut);
  if (!file) return;
  const tail = cut === -1 ? '' : target.slice(cut);
  let decoded = file;
  try { decoded = decodeURIComponent(file); } catch { /* retain the original spelling */ }
  return { file, tail, resolved: path.posix.normalize(path.posix.join(path.posix.dirname(from), decoded)) };
}
