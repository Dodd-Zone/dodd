import path from 'node:path';

const INLINE = /(\]\()(<?)([^)\s>]+)(>?)((?:\s+"[^"]*")?\))/g;
const REFERENCE = /^(\s{0,3}\[[^\]\n]+\]:\s*)(<?)(\S+?)(>?)(?=\s|$)/gm;

export function* markdownTargets(text) {
  for (const pattern of [INLINE, REFERENCE]) {
    for (const match of text.matchAll(pattern)) yield match[3];
  }
}

export function rewriteMarkdownTargets(text, rewrite) {
  return text.replace(INLINE, (all, open, lt, target, gt, close) => open + lt + rewrite(target) + gt + close)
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
