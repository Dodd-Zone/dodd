// What setup and migration 0021 do so that a workspace has Dodd's rules, without a question from Claude
// Code (packages/core-lib/src/core-rules.mjs has the why and the states of the copy).
//
//   - the copy is missing or has older rules: it is written, whatever other files may load;
//   - the owner edited it, or a newer Dodd wrote it (another computer with this workspace, or before a rollback): it stays;
//   - it holds only its first line: the owner does without the rules. It stays; an import of the core's file
//     still changes to the copy, so that no rules load through it;
//   - it has this Dodd's rules under a damaged first line: that line is repaired, or an older Dodd would replace them;
//   - the owner has another file of that name: it moves to dodd-core.own.md beside it, where it still loads;
//   - CLAUDE.md imports the core's file: only the path in that import changes, to the copy. The line stays
//     because Claude Code loads a file once however it is reached, and because an older Dodd, or a pack's own
//     Codex sync, finds the rules only through an import;
//   - CLAUDE.md has the owner's own version of the rules (imported, or as text): nothing is changed. The same
//     when CLAUDE.md or the rules folder is a link out of the workspace, or CLAUDE.md can't be read.
//
// Whether the rules also load from another file only decides a sentence of doctor (loadedTwice).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CORE_RULES_FILE, CORE_RULES_SOURCE, coreRulesText, holdsCoreRules, newerCopy, readCoreRules } from '../../../packages/core-lib/src/core-rules.mjs';

const canonical = (file) => {
  let p = path.resolve(file);
  try { p = fs.realpathSync.native(p); } catch { /* a missing file keeps its path */ }
  return process.platform === 'win32' ? p.toLowerCase() : p;
};
/** Why a migration must not write `file`: it is a link, or is reached through one that leaves the workspace. */
function linkedAway(ws, file) {
  const at = path.join(ws, file);
  if (file === CORE_RULES_FILE && fs.lstatSync(at, { throwIfNoEntry: false })?.isSymbolicLink()) return true;
  if (!fs.existsSync(ws)) return false;
  let there = at;
  while (!fs.lstatSync(there, { throwIfNoEntry: false })) there = path.dirname(there);
  if (!fs.existsSync(there)) return true; // a link to nothing: left alone, not a failed update
  const rel = path.relative(canonical(ws), canonical(there));
  return rel.startsWith('..') || path.isAbsolute(rel);
}
/**
 * Where else Claude Code may find rules for a session here: the user's own files, and those of this folder and
 * the folders above. Only for the sentence of loadedTwice().
 */
function otherFiles(ws, home) {
  // As the doctor does it: another home than this user's has its own .claude.
  const config = home === os.homedir() && process.env.CLAUDE_CONFIG_DIR ? path.resolve(process.env.CLAUDE_CONFIG_DIR) : null;
  const user = config ?? path.join(home, '.claude');
  // A file with `paths` loads only beside such files.
  const always = (file) => { try { return !/^\uFEFF?---\r?\n(?:(?!---).*\r?\n)*?paths\s*:/.test(fs.readFileSync(file, 'utf8')); } catch { return false; } };
  // Not readdir's own `recursive`: it follows links, and two that lead back to the folder never come to an end. A linked file counts.
  const inFolder = (dir) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { /* none, or not readable */ }
    return entries.flatMap((e) => (e.isDirectory() ? inFolder(path.join(dir, e.name)) : e.name.endsWith('.md') ? [path.join(dir, e.name)] : []));
  };
  const rules = (dir) => inFolder(path.join(dir, 'rules')).filter(always);
  const found = [path.join(user, 'CLAUDE.md'), ...rules(user)].map((file) => ({ file, users: true }));
  let start = path.resolve(ws);
  try { start = fs.realpathSync.native(start); } catch { /* not made yet */ }
  for (let dir = start; ; dir = path.dirname(dir)) {
    const dot = path.join(dir, '.claude');
    // The .claude of the home folder is the user's own, and is not read when CLAUDE_CONFIG_DIR names another.
    const files = [path.join(dir, 'CLAUDE.md'), path.join(dir, 'CLAUDE.local.md'), ...(canonical(dir) === canonical(home) ? [] : [path.join(dot, 'CLAUDE.md'), ...rules(dot)])];
    found.push(...files.map((file) => ({ file, users: false })));
    if (dir === path.dirname(dir)) break;
  }
  const not = [path.join(ws, 'CLAUDE.md'), path.join(ws, CORE_RULES_FILE)].map(canonical);
  return found.filter(({ file }) => !not.includes(canonical(file)) && fs.existsSync(file));
}
/** Is there and can't be read now: left alone, not a failed update. */
const UNREADABLE = new Set(['EACCES', 'EPERM', 'EBUSY', 'EISDIR', 'ENOTDIR', 'ELOOP', 'EIO', 'UNKNOWN']);
const TEMPLATE_WORDS = /The Dodd core instructions are imported below \(edit the path to point at your(\r?\n)core checkout\)\./;

/** Every `@path` that Claude Code follows, also inside a sentence: [{ from, to, target }] by position; not in code. */
function importsIn(text) {
  const found = [];
  let fence = null;
  let at = 0;
  for (const line of text.split('\n')) {
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (marker && !fence) fence = marker;
    else if (marker && marker[0] === fence[0] && marker.length >= fence.length && line.trim() === marker) fence = null;
    else if (!fence) {
      const plain = line.replace(/`[^`]*`/g, (code) => ' '.repeat(code.length));
      // As Claude Code reads it: `\ ` is a space inside a path; emphasis may stand around an import, and punctuation,
      // `#part` or a tag behind it. One that is missed here loads the rules twice.
      for (const m of plain.matchAll(/(?<=(?:^|\s)[*_]{0,3})@(?:"([^"]+)"|'([^']+)'|((?:\\ |\S)+))/g)) {
        const bare = m[3]?.slice(0, m[3].search(/[.,;:!?)\]*_]*(?:#[^\\/]*|<\S*)?$/));
        const from = at + m.index;
        found.push({ from, to: from + (bare === undefined ? m[0].length : bare.length + 1), target: m[1] ?? m[2] ?? bare.replaceAll('\\ ', ' ') });
      }
    }
    at += line.length + 1;
  }
  return found;
}

/** `file` and what it imports, also inside a sentence: [{ file, text }], `file` canonical. */
function reached(file, home, found = new Map(), depth = 0) {
  const key = canonical(file);
  if (depth > 5 || found.has(key)) return [...found.values()];
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return [...found.values()]; }
  found.set(key, { file: key, text });
  for (const i of importsIn(text)) reached(path.resolve(path.dirname(file), i.target.replace(/^~(?=[\\/])/, home)), home, found, depth + 1);
  return [...found.values()];
}

/** Is `file` the core's rules, here or in another checkout of Dodd? */
const isCores = (file, core) => canonical(file) === canonical(path.join(core, CORE_RULES_SOURCE))
  || (path.basename(file).toLowerCase() === CORE_RULES_SOURCE.toLowerCase() && fs.existsSync(path.join(path.dirname(file), 'templates', 'workspace', 'dodd.config.yaml')));

/**
 * { state, newer, own, mine, file, moved, claudeMd }: `state` of the copy, `newer` the sentence about a newer copy that is
 * left alone or null, `own` why nothing is done, `mine` whether that is the owner's own version of the rules, `file` the
 * copy's new text or null, `moved` where the owner's file of that name goes or null, `claudeMd` the new CLAUDE.md or null.
 * Only reads.
 */
export function planCoreRules(ws, core, { home = os.homedir() } = {}) {
  let copy;
  try { copy = readCoreRules(ws, core); } catch (e) {
    if (!UNREADABLE.has(e.code)) throw e;
    return { state: 'unreadable', newer: null, own: `${CORE_RULES_FILE} can't be read (${e.code})`, mine: false, file: null, moved: null, claudeMd: null };
  }
  const { state } = copy;
  const none = { state, cut: copy.cut === true, newer: state === 'newer' ? newerCopy(copy) : null, own: null, mine: false, file: null, moved: null, claudeMd: null };
  const ownRules = (own) => ({ ...none, own, mine: true });
  if (canonical(ws) === canonical(core)) return { ...none, own: 'this workspace is the core itself' };
  for (const file of [CORE_RULES_FILE, 'CLAUDE.md']) if (linkedAway(ws, file)) return { ...none, own: `${file} is a link, or in a linked folder` };
  let raw = null;
  try {
    // Strictly: replacement characters written back would destroy what the owner wrote.
    raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(fs.readFileSync(path.join(ws, 'CLAUDE.md')));
  } catch (e) {
    if (e.code === 'ERR_ENCODING_INVALID_ENCODED_DATA') return { ...none, own: 'CLAUDE.md is not UTF-8 text' };
    if (UNREADABLE.has(e.code)) return { ...none, own: `CLAUDE.md can't be read (${e.code})` };
    if (e.code !== 'ENOENT') throw e;
  }
  const copyFile = canonical(path.join(ws, CORE_RULES_FILE));
  const abs = (target) => path.resolve(ws, target.replace(/^~(?=[\\/])/, home));

  const direct = [];
  for (const i of importsIn(raw ?? '')) {
    if (path.basename(i.target.replaceAll('\\', '/')).toLowerCase() !== CORE_RULES_SOURCE.toLowerCase()) continue;
    const file = abs(i.target);
    // A path that leads nowhere any more counts as the core's file.
    if (fs.existsSync(file) && !isCores(file, core)) return ownRules(`CLAUDE.md imports ${i.target}, a version of your own`);
    direct.push(i);
  }
  if (raw !== null && holdsCoreRules(raw)) return ownRules('CLAUDE.md has the rules itself, as text');
  // Known by their title: the owner's own version under another name, or behind another file, counts too.
  for (const r of importsIn(raw ?? '')) {
    if (direct.some((d) => d.target === r.target)) continue;
    if (reached(abs(r.target), home).some((s) => s.file !== copyFile && !isCores(s.file, core) && holdsCoreRules(s.text))) return ownRules(`CLAUDE.md imports ${r.target}, which brings a version of your own`);
  }

  const plan = { ...none };
  // Without a version of its own a repaired line would be as unreadable as before.
  if (['absent', 'stale', 'foreign'].includes(state) || (state === 'current' && copy.damaged && copy.own)) plan.file = coreRulesText(copy.source, copy.own);
  if (state === 'foreign') {
    const name = (n) => CORE_RULES_FILE.replace(/\.md$/, `.own${n > 1 ? `-${n}` : ''}.md`);
    let n = 1;
    while (fs.existsSync(path.join(ws, name(n)))) n++;
    plan.moved = name(n);
  }
  if (direct.length) {
    let text = raw;
    for (const i of direct.toReversed()) text = `${text.slice(0, i.from)}@${CORE_RULES_FILE}${text.slice(i.to)}`;
    plan.claudeMd = text.replace(TEMPLATE_WORDS, (_, eol) => `The Dodd core instructions are imported below (Dodd writes that file again at${eol}each update).`);
  }
  return plan;
}

/**
 * Doctor's sentence when the copy is there and the rules also load from another file, else null. Nothing else
 * hangs on it, so it is a simple look: it doesn't ask whether an import outside the workspace was allowed.
 */
export function loadedTwice(ws, core, { home = os.homedir() } = {}) {
  try {
    const { text } = readCoreRules(ws, core);
    if (text === null || !holdsCoreRules(text) || canonical(ws) === canonical(core)) return null;
    const there = `loaded twice: ${CORE_RULES_FILE} is there, and`;
    const { own, mine } = planCoreRules(ws, core, { home });
    if (mine) return `${there} ${own}. Take one of them away, with its line in CLAUDE.md`;
    const copyFile = canonical(path.join(ws, CORE_RULES_FILE));
    const brings = (file) => reached(file, home).find((s) => s.file !== copyFile && (isCores(s.file, core) || holdsCoreRules(s.text)));
    // An import of the core's file right in CLAUDE.md is the update's to change.
    let claudeMd = '';
    try { claudeMd = fs.readFileSync(path.join(ws, 'CLAUDE.md'), 'utf8'); } catch { /* none, or not readable */ }
    for (const { target } of importsIn(claudeMd)) {
      const file = path.resolve(ws, target.replace(/^~(?=[\\/])/, home));
      if (path.basename(file).toLowerCase() !== CORE_RULES_SOURCE.toLowerCase() && brings(file)) return `${there} CLAUDE.md imports ${target}, which brings the rules, too. Take them out of that file, or its line out of CLAUDE.md`;
    }
    const inside = canonical(ws) + path.sep;
    for (const { file, users } of otherFiles(ws, home)) {
      const found = brings(file);
      if (!found) continue;
      const unless = !users && found.file !== canonical(file) && !found.file.startsWith(inside) ? " (not if you answered No to Claude Code's question about outside files)" : '';
      return `${there} ${file} brings the rules, too${unless}. Take them out of that file`;
    }
  } catch { /* no sentence: the doctor's other rows say what is wrong */ }
  return null;
}
