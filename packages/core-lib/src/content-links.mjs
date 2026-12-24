import path from 'node:path';

// Inline links are found by a scanner, not a regex: content from any writer is parsed here, and the
// old pattern re-scanned the same target run from every `](` inside it (quadratic on a long run of
// them). Each target run and each tail is looked at once, so the cost is linear in the text.
// A target is `<…>` (spaces and brackets allowed), or plain with its brackets in pairs; a title is
// "…", '…' or (…). content-links.selftest.mjs checks this against a slow reading of the same rules.
// A definition's address stands on its line or the next one, never after an empty line.
const REFERENCE = /^(\s{0,3}\[[^\]\n]+\]:[ \t]*(?:\r?\n[ \t]*)?)(?:(<)([^<>\n]*)(>)(?=\s|$)|(<?)(\S+?)(>?)(?=\s|$))/gm;

/** Whether what a definition has after "]:" can be an address. "[^1]: [paper](a.md)" is a footnote that holds a
 *  link, and "[TODO]: `a.ts`" or "**`a.ts`**" is code. `angle`: what stands in <…>; else `plain`. */
const isAddress = (angle, plain) => {
  const address = angle ?? plain ?? '';
  return address !== '' && !address.includes('](') && (angle !== undefined || !/^!?\[|`/.test(address));
};

// Nothing, or one title, which may hold escaped quotes and go on over lines up to an empty one.
const TITLE = /^[ \t]*(?:(?:"[^"\\]*(?:\\[\s\S][^"\\]*)*"|'[^'\\]*(?:\\[\s\S][^'\\]*)*'|\([^()\\]*(?:\\[\s\S][^()\\]*)*\))[ \t]*)?(?=\r?\n|\r?$)/;

/** Whether nothing but a title stands from `at`, where a definition's address ends. */
export function onlyTitleAt(text, at) {
  const found = TITLE.exec(text.slice(at)); // V8 copies nothing for a slice
  return !!found && !/\n[ \t]*\r?\n/.test(found[0]);
}

/** Yield { t, e, end } for each inline link: the target is text.slice(t, e), the match ends at end. */
function* inlineLinks(text) {
  const n = text.length;
  const delimiter = /[)>\s]/g;
  const blank = /[>\s]/g;
  const angleStop = /[<>\n]/g;
  const paren = /[()]/g;
  const spaces = /\s+/y;
  let runFrom = -1; // The last target run: every position in [runFrom, runTo] ends at runTo.
  let runTo = -1;
  let nextOpen = -2; // The first "(" at or after some earlier position.
  let pairs = null; // The last run read for brackets in pairs: where a target from each position ends.
  const tails = new Map(); // The closing part after a target that ends at e: where the match ends, or -1.
  const runEnd = (p) => {
    if (p >= runFrom && p <= runTo) return runTo;
    delimiter.lastIndex = p;
    const m = delimiter.exec(text);
    runFrom = p;
    runTo = m ? m.index : n;
    return runTo;
  };
  /** Where a target from p ends when its brackets pair up; -1 when one stays open. */
  const pairedEnd = (p) => {
    if (!pairs || p < pairs.from || p >= pairs.to) {
      blank.lastIndex = p;
      const m = blank.exec(text);
      const to = m ? m.index : n;
      if (to === p) return p;
      const length = to - p;
      const match = new Int32Array(length).fill(-1);
      const open = [];
      for (let i = 0; i < length; i++) {
        if (text[p + i] === '(') open.push(i);
        else if (text[p + i] === ')' && open.length) match[open.pop()] = i;
      }
      const ends = new Int32Array(length);
      const after = (i) => (i + 1 === length ? to : ends[i + 1]);
      for (let i = length - 1; i >= 0; i--) {
        if (text[p + i] === ')') ends[i] = p + i;
        else if (text[p + i] === '(') ends[i] = match[i] === -1 ? -1 : after(match[i]);
        else ends[i] = after(i);
      }
      pairs = { from: p, to, ends };
    }
    return pairs.ends[p - pairs.from];
  };
  const closeAt = (j) => {
    if (text[j] === ')') return j + 1;
    spaces.lastIndex = j;
    const m = spaces.exec(text);
    if (!m) return -1;
    const q = j + m[0].length;
    let k = -1;
    if (text[q] === '"' || text[q] === "'") k = text.indexOf(text[q], q + 1);
    else if (text[q] === '(') {
      paren.lastIndex = q + 1;
      const close = paren.exec(text);
      if (close?.[0] === ')') k = close.index;
    }
    return k !== -1 && text[k + 1] === ')' ? k + 2 : -1;
  };
  const tail = (e) => {
    let end = tails.get(e);
    if (end === undefined) tails.set(e, end = closeAt(text[e] === '>' ? e + 1 : e));
    return end;
  };
  /** `<…>`, then the closing part. */
  const angled = (s) => {
    angleStop.lastIndex = s + 1;
    const m = angleStop.exec(text);
    if (!m || m[0] !== '>') return;
    const end = closeAt(m.index + 1);
    if (end !== -1) return { t: s + 1, e: m.index, end };
  };
  const plain = (t) => {
    const e = runEnd(t);
    if (nextOpen !== -1 && nextOpen < t) nextOpen = text.indexOf('(', t);
    // Without a "(" before the first ")", brackets change nothing.
    if (nextOpen >= t && nextOpen < e) {
      const paired = pairedEnd(t);
      if (paired > t) {
        const end = tail(paired);
        if (end !== -1) return { t, e: paired, end };
      }
    }
    if (e <= t) return;
    const end = tail(e);
    if (end !== -1) return { t, e, end };
  };
  let pos = 0;
  while (pos < n) {
    const i = text.indexOf('](', pos);
    if (i === -1) return;
    const s = i + 2;
    // With a "<" the target starts after it; if that fails the "<" is the target's first character.
    const found = text[s] === '<' ? angled(s) ?? plain(s + 1) ?? plain(s) : plain(s);
    if (!found) { pos = i + 1; continue; }
    if (found.e > found.t) yield found;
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
  for (const match of text.matchAll(REFERENCE)) if (isAddress(match[3], match[6])) yield match[3] ?? match[6];
}

/** `rewrite(target, { angle })` gives the new target; `angle`: it stands in <…>. A target after a "<" that
 *  nothing closes is left alone, and so is a definition with words after its address. */
export function rewriteMarkdownTargets(text, rewrite) {
  let out = '';
  let last = 0;
  for (const { t, e } of inlineLinks(text)) {
    const angle = text[t - 1] === '<' && text[e] === '>';
    if (!angle && (text[t - 1] === '<' || text[t] === '<')) continue;
    out += text.slice(last, t) + rewrite(text.slice(t, e), { angle });
    last = e;
  }
  return (out + text.slice(last))
    .replace(REFERENCE, (all, open, lt, angle, gt, lt2, target, gt2, at, whole) => {
      // "[TODO]: check the plan" and footnotes are words.
      if (!isAddress(angle, target) || !onlyTitleAt(whole, at + all.length)) return all;
      if (lt) return angle ? open + lt + rewrite(angle, { angle: true }) + gt : all;
      if (lt2 && !gt2) return all;
      // "(../a.ts)" and "**../a.ts**" are words too: no address goes up again after a name.
      if (/(?:^|\/)(?!\.\.?\/)[^/]+\/\.\.(?:\/|$)/.test(target)) return all;
      return open + lt2 + rewrite(target, { angle: false }) + gt2;
    });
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
