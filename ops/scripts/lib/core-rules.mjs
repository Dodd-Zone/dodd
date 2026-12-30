// What setup and migration 0021 do so that a workspace has Dodd's rules exactly once, without a question
// from Claude Code (packages/core-lib/src/core-rules.mjs has the why and the states of the copy).
//
//   - the copy is missing or has older rules: it is written;
//   - the owner edited it, or a newer Dodd wrote it (another computer with this workspace, or before a rollback): it stays;
//   - it has this Dodd's rules under a damaged first line: that line is repaired, or an older Dodd would replace them;
//   - the owner has another file of that name: it moves to dodd-core.own.md beside it, where it still loads;
//   - CLAUDE.md imports the core's file: only the path in that import changes, to the copy. The line stays
//     because Claude Code loads a file once however it is reached, and because an older Dodd, or a pack's own
//     Codex sync, finds the rules only through an import;
//   - the rules come in another way of the owner's (their own version of the file, a file between, or as text in CLAUDE.md):
//     nothing is changed. The same when CLAUDE.md or the rules folder is a link out of the workspace.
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
 * What Claude Code loads in a session here besides CLAUDE.md and the copy: [{ file, all }], from this folder, those above
 * and the user's own. `all`: every import in it is followed. Without a Yes to outside files that is so only in the
 * user's own; one of the others that merely imports the rules doesn't bring them then.
 */
function alsoLoaded(ws, home) {
  // As the doctor does it: another home than this user's has its own .claude.
  const config = home === os.homedir() && process.env.CLAUDE_CONFIG_DIR ? path.resolve(process.env.CLAUDE_CONFIG_DIR) : null;
  const user = config ?? path.join(home, '.claude');
  // Claude Code keeps the answer under the Git folder that the workspace is in, else under the workspace.
  let answered = path.resolve(ws);
  for (let dir = answered; ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, '.git'))) { answered = dir; break; }
    if (dir === path.dirname(dir)) break;
  }
  let yes = false;
  try {
    const { projects } = JSON.parse(fs.readFileSync(path.join(config ?? home, '.claude.json'), 'utf8'));
    yes = Object.entries(projects).some(([dir, p]) => p?.hasClaudeMdExternalIncludesApproved === true && canonical(dir) === canonical(answered));
  } catch { /* no answer yet */ }
  // Subfolders count; a file with `paths` loads only beside such files, so it doesn't bring the rules to every session.
  const always = (file) => { try { return !/^\uFEFF?---\r?\n(?:(?!---).*\r?\n)*?paths\s*:/.test(fs.readFileSync(file, 'utf8')); } catch { return true; } };
  // Not readdir's own `recursive`: it follows links, and two that lead back to the folder never come to an end. A linked file counts.
  const inFolder = (dir) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { /* none, or not readable */ }
    return entries.flatMap((e) => (e.isDirectory() ? inFolder(path.join(dir, e.name)) : e.name.endsWith('.md') ? [path.join(dir, e.name)] : []));
  };
  const rules = (dir) => inFolder(path.join(dir, 'rules')).filter(always);
  const found = [path.join(user, 'CLAUDE.md'), ...rules(user)].map((file) => ({ file, all: true }));
  let start = path.resolve(ws);
  try { start = fs.realpathSync.native(start); } catch { /* not made yet */ }
  // A rules file (not a CLAUDE.md) that is linked out of the workspace is an outside file to Claude Code: without a Yes it doesn't load.
  const loads = (file) => yes || !fs.lstatSync(file).isSymbolicLink() || canonical(file).startsWith(canonical(ws) + path.sep);
  for (let dir = start; ; dir = path.dirname(dir)) {
    const dot = path.join(dir, '.claude');
    // The .claude of the home folder is the user's own, and is not read when CLAUDE_CONFIG_DIR names another.
    const files = [path.join(dir, 'CLAUDE.md'), path.join(dir, 'CLAUDE.local.md'), ...(canonical(dir) === canonical(home) ? [] : [path.join(dot, 'CLAUDE.md'), ...rules(dot).filter(loads)])];
    found.push(...files.map((file) => ({ file, all: yes })));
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

/** `file` and what it imports, also inside a sentence, as far as `follows` says yes: [{ file, text }], `file` canonical. */
function reached(file, home, follows = () => true, found = new Map(), depth = 0) {
  const key = canonical(file);
  if (depth > 5 || found.has(key) || !follows(key)) return [...found.values()];
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return [...found.values()]; }
  found.set(key, { file: key, text });
  for (const i of importsIn(text)) reached(path.resolve(path.dirname(file), i.target.replace(/^~(?=[\\/])/, home)), home, follows, found, depth + 1);
  return [...found.values()];
}

/**
 * { state, twice, newer, own, file, moved, claudeMd }: `state` of the copy, `newer` the sentence about a newer copy that is
 * left alone or null, `twice` the one about rules that load twice or null, `own` why nothing is done, `file` the copy's new
 * text or null, `moved` where the owner's file of that name goes or null, `claudeMd` the new CLAUDE.md or null.
 * Only reads. `template`: the caller writes a missing CLAUDE.md from the template, whose line leads to the copy.
 */
export function planCoreRules(ws, core, { home = os.homedir(), template = false } = {}) {
  let copy;
  try { copy = readCoreRules(ws, core); } catch (e) {
    if (!UNREADABLE.has(e.code)) throw e;
    return { state: 'unreadable', twice: null, newer: null, own: `${CORE_RULES_FILE} can't be read (${e.code})`, file: null, moved: null, claudeMd: null };
  }
  const { state } = copy;
  // The owner's rules stay, and so does the copy: which of the two goes is theirs to say.
  const ownRules = (own, way = 'Take one of them away, with its line in CLAUDE.md') => ({ ...none, own, twice: copy.text !== null && holdsCoreRules(copy.text) ? `loaded twice: ${CORE_RULES_FILE} is there, and ${own}. ${way}` : null });
  const none = { state, twice: null, newer: state === 'newer' ? newerCopy(copy) : null, own: null, file: null, moved: null, claudeMd: null };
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
  const coreFile = canonical(path.join(core, CORE_RULES_SOURCE));
  const copyFile = canonical(path.join(ws, CORE_RULES_FILE));
  const abs = (target) => path.resolve(ws, target.replace(/^~(?=[\\/])/, home));

  const direct = [];
  for (const i of importsIn(raw ?? '')) {
    if (path.basename(i.target.replaceAll('\\', '/')).toLowerCase() !== CORE_RULES_SOURCE.toLowerCase()) continue;
    const file = abs(i.target);
    // Another checkout of Dodd counts as the core's file; so does a path that leads nowhere any more.
    const ours = !fs.existsSync(file) || canonical(file) === coreFile || fs.existsSync(path.join(path.dirname(file), 'templates', 'workspace', 'dodd.config.yaml'));
    if (!ours) return ownRules(`CLAUDE.md imports ${i.target}, a version of your own`);
    direct.push(i);
  }
  if (raw !== null && holdsCoreRules(raw)) return ownRules('CLAUDE.md has the rules itself, as text');
  // Known by their title: the owner's own version under another name counts too.
  // importsIn(), not instructionReferences(): an import inside a sentence brings the rules as well.
  const brings = (file, follows) => reached(file, home, follows).some((s) => s.file === coreFile || (s.file !== copyFile && holdsCoreRules(s.text)));
  for (const r of importsIn(raw ?? '')) {
    if (direct.some((d) => d.target === r.target)) continue;
    if (brings(abs(r.target))) return ownRules(`CLAUDE.md imports ${r.target}, which brings the rules`);
  }
  const inside = canonical(ws) + path.sep;
  const other = alsoLoaded(ws, home).find(({ file, all }) => brings(file, (f) => all || f === canonical(file) || f.startsWith(inside)));
  const also = other ? ownRules(`${other.file} brings the rules, too`, 'Take them out of that file') : none;
  // With an import of the copy in CLAUDE.md the copy has to be there.
  if (other && !(raw === null ? template : importsIn(raw).some((i) => canonical(abs(i.target)) === copyFile))) return also;

  const plan = { ...none, twice: also.twice };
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
