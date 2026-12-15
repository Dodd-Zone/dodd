// Rewrite references to moved folders inside text, in every form the tools on a
// Windows machine store them: C:\a\b, JSON-escaped C:\\a\\b, C:/a/b, /c/a/b
// (git-bash), \\?\C:\a\b and Claude Code's project-folder name (C--a-b). Relative
// ../b references depend on where the file is, so rewriteRelative handles them.
// Used by move-workspace.mjs.
//
// A path only matches up to a boundary (a separator, quote, space, end, ...), so
// moving C:\Lab\jarvis never touches C:\Lab\jarvis_org or C:\Lab\jarvis-transfer.
// Each spot is rewritten once, by the longest moved folder it names, so moves can
// chain: C:\Lab\dodd -> C:\Lab\org\dodd while C:\Lab\org\dodd -> C:\Lab\org\core.
import path from 'node:path';

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// What may follow a path: a separator (\, /), a quote, whitespace, punctuation,
// NUL (the desktop app stores "<path>\0<branch>"), end.
const AFTER = `(?=$|[\\\\/"'\`\\s;,:)\\]}>|*?&=\\u0000])`;

/** C:\a\b with backslashes, no trailing separator. */
export function normalizeWinPath(p) {
  let s = path.win32.resolve(p).replace(/\//g, '\\');
  if (s.length > 3 && s.endsWith('\\')) s = s.slice(0, -1);
  return s;
}

/** Claude Code's folder name for a project path: every non-alphanumeric character is '-'. */
export function claudeKey(p) {
  return normalizeWinPath(p).replace(/[^A-Za-z0-9]/g, '-');
}

/** The forms one absolute path takes in stored text. */
function forms(p) {
  const fwd = p.replace(/\\/g, '/');
  const drive = p[0].toLowerCase();
  return [
    { name: 'json', text: p.replace(/\\/g, '\\\\') },
    { name: 'back', text: p },
    { name: 'fwd', text: fwd },
    { name: 'msys', text: `/${drive}${fwd.slice(2)}` },
  ];
}

/**
 * A rewriter for a set of moves [{from, to}] (absolute paths). Its `text(s)`
 * rewrites every reference in a string; `value(s)` the same for one stored
 * value; `count` tallies replacements made so far.
 */
export function makeRewriter(moves) {
  const ms = moves
    .map((m) => ({ from: normalizeWinPath(m.from), to: normalizeWinPath(m.to) }))
    .sort((a, b) => b.from.length - a.from.length);
  // One rule per stored form, matching every moved folder at once (longest first),
  // so text a move has just rewritten is never matched again by another move.
  const rules = [];
  for (const name of ['json', 'back', 'fwd', 'msys']) {
    const pairs = ms.map((m) => [forms(m.from).find((f) => f.name === name).text, forms(m.to).find((f) => f.name === name).text]);
    const lookup = new Map(pairs.map(([f, t]) => [f.toLowerCase(), t]));
    const before = name === 'msys' ? '(?<![A-Za-z0-9_.~/-])' : '(?<![A-Za-z0-9_.~-])';
    const re = new RegExp(before + '(?:' + pairs.map(([f]) => esc(f)).join('|') + ')' + AFTER, 'gi');
    rules.push([re, (hit) => {
      const to = lookup.get(hit.toLowerCase());
      // Keep the drive letter's case as stored (Codex keeps some paths lower-cased).
      return /^[a-z]/.test(hit) && /^[A-Z]/.test(to) ? to[0].toLowerCase() + to.slice(1) : to;
    }]);
  }
  // Claude Code project-folder names, e.g. in a memory path.
  const keys = new Map(ms.map((m) => [claudeKey(m.from), claudeKey(m.to)]));
  rules.push([new RegExp('(?<![A-Za-z0-9-])(?:' + [...keys.keys()].map(esc).join('|') + `)(?=$|[\\\\/"'\\s])`, 'g'), (hit) => keys.get(hit)]);
  const out = {
    count: 0,
    text(s) {
      if (typeof s !== 'string' || !s) return s;
      let r = s;
      for (const [re, fn] of rules) {
        r = r.replace(re, (...a) => {
          const next = fn(...a);
          if (next !== a[0]) out.count++; // count real changes only
          return next;
        });
      }
      return r;
    },
    /** True when the string mentions any moved path (cheap pre-check). */
    mentions(s) {
      if (typeof s !== 'string') return false;
      const low = s.toLowerCase();
      return ms.some((m) => forms(m.from).some((f) => low.includes(f.text.toLowerCase())) || s.includes(claudeKey(m.from)));
    },
    moves: ms,
  };
  out.value = out.text;
  return out;
}

// A relative reference: one or more ../ (or ..\, or JSON's ..\\), then path segments.
// It starts a word, or follows a batch file's own folder (%~dp0..\x).
const RELATIVE = /(?:(?<=%~dp0)|(?<![A-Za-z0-9_.~-]))((?:\.\.(?:\\\\|\\|\/))+)((?:[A-Za-z0-9_.~@+-]+(?:\\\\|\\|\/))*[A-Za-z0-9_.~@+-]+)/g;

/**
 * Rewrite the relative references (../x/y) in a file's text after a move. Each is
 * resolved from where the file was (`oldDir`), followed through the moves
 * (`finalOf`), and written again relative to where the file is now (`newDir`),
 * with the separator it had. Only references to something that exists are touched
 * (`existsAt(oldTarget, newTarget)` decides), so prose that happens to contain
 * "../" is left alone. Returns { text, count }.
 */
export function rewriteRelative(text, { oldDir, newDir, finalOf, existsAt }) {
  let count = 0;
  const next = text.replace(RELATIVE, (all, dots, rest) => {
    const sep = dots.includes('/') ? '/' : dots.includes('\\\\') ? '\\\\' : '\\';
    const rel = (dots + rest).split(sep).join('\\');
    const oldTarget = path.win32.resolve(oldDir, rel);
    const newTarget = finalOf(oldTarget);
    if (!existsAt(oldTarget, newTarget)) return all;
    const r = path.win32.relative(newDir, newTarget);
    // A target that is now inside the file's own folder is left as written.
    if (!r.startsWith('..') || r.toLowerCase() === rel.toLowerCase()) return all;
    count++;
    return r.split('\\').join(sep);
  });
  return { text: next, count };
}

/** Rewrite every string (and, with `keys`, every object key) in a JSON value.
 *  A renamed key never overwrites a key that already has the new name: that one
 *  was written under the new path (e.g. a ~/.claude.json project entry made
 *  after a move), so it wins and the stale old entry is dropped. */
export function rewriteJson(value, rw, { keys = false } = {}) {
  if (typeof value === 'string') return rw.text(value);
  if (Array.isArray(value)) return value.map((v) => rewriteJson(v, rw, { keys }));
  if (value && typeof value === 'object') {
    const out = {};
    const renamed = [];
    for (const [k, v] of Object.entries(value)) {
      const nk = keys ? rw.text(k) : k;
      if (nk === k) out[k] = rewriteJson(v, rw, { keys });
      else renamed.push([nk, v]);
    }
    for (const [nk, v] of renamed) if (!(nk in out)) out[nk] = rewriteJson(v, rw, { keys });
    return out;
  }
  return value;
}
