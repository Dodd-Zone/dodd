// The workspace's copy of Dodd's own rules: <workspace>/.claude/rules/dodd-core.md holds the core's
// CLAUDE.core.md. Claude Code loads a file in the workspace without a question; an import of the core's
// file asks "Allow external CLAUDE.md file imports?" with No chosen, and after No the rules are missing.
//
// Setup writes the copy, and migration 0021 writes it again at each update (ops/scripts/lib/core-rules.mjs
// decides what to do). The first line names the Dodd that wrote the copy and has a hash of the text below it: a copy
// that only has older rules is replaced, one that its owner edited, or that a newer Dodd wrote, is not. That line is a
// comment, so Claude Code doesn't load it. Everything is compared as LF text without a byte order mark.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const CORE_RULES_FILE = '.claude/rules/dodd-core.md';
export const CORE_RULES_SOURCE = 'CLAUDE.core.md';

/** The copy's first line, also a damaged one: only what is still readable in it counts. */
const HEADER = /^<!-- Dodd's own rules[^\n]*(?:\n+|$)/;
const VERSION = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
/** The title every version of the core's rules has: how a copy that somebody made by hand is known. */
const TITLE = /^# Dodd — AI Operations Center\s*$/m;

/** Does a text hold Dodd's rules, whoever wrote or changed them? */
export const holdsCoreRules = (text) => TITLE.test(norm(text));

const norm = (text) => text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
// Without what ends the file: an editor's added or removed newline is no edit, and must not stop the updates.
const sha = (text) => crypto.createHash('sha256').update(`${text.trimEnd()}\n`).digest('hex').slice(0, 16);

/** Is version `a` newer than `b`? Both are readable. A pre-release is older than its release. */
function isNewer(a, b) {
  const [x, y] = [VERSION.exec(a), VERSION.exec(b)];
  for (let i = 1; i < 4; i++) if (Number(x[i]) !== Number(y[i])) return Number(x[i]) > Number(y[i]);
  if (!x[4] || !y[4]) return !x[4] && !!y[4];
  return x[4].localeCompare(y[4], 'en', { numeric: true }) > 0;
}

/** The file's whole text for this source, written by the Dodd of this version (null: not known, so not named). */
export function coreRulesText(source, version = null) {
  const body = norm(source);
  return `<!-- Dodd's own rules, a copy of CLAUDE.core.md (${version ? `Dodd ${version}, ` : ''}sha256:${sha(body)}). Don't edit this file: each update writes it again. Your rules go into CLAUDE.md. -->\n\n${body}`;
}

/**
 * What a copy (`text`, null for no file) is, compared with the rules `source` of a Dodd of the version `own` (null:
 * not known): { state, version, damaged }.
 *   absent   no file
 *   current  this Dodd's rules
 *   stale    Dodd's file with other, mostly older rules: may be replaced
 *   newer    Dodd's file, written by a newer Dodd, or by one of a known version when `own` is not known: is left alone
 *   edited   Dodd's rules, changed by the owner, or with a Git merge conflict: is left alone, and loads as it is
 *   foreign  a file of the owner's that has nothing to do with Dodd's
 * A file that holds only a first line is "edited", whatever that line says, and `cut` is true: that is how an owner
 * keeps the rules out of a workspace, for good.
 * `version` is that of the Dodd that wrote the text, or null: a first line that doesn't belong to the text says nothing.
 * `damaged`: the text is Dodd's, and its first line is missing, unreadable or there twice.
 */
export function coreRulesState(text, source, own = null) {
  if (text === null) return { state: 'absent', version: null, damaged: false };
  let body = norm(text);
  const lines = [];
  for (let m; (m = HEADER.exec(body)); body = body.slice(m[0].length)) lines.push(m[0].trimEnd());
  const matching = lines.filter((l) => /\bsha256:([0-9a-f]{16})\)/.exec(l)?.[1] === sha(body));
  const version = matching.filter((l) => l.endsWith('-->')).map((l) => /\(Dodd ([^\s,()]+), /.exec(l)?.[1]).filter((v) => VERSION.test(v ?? ''))
    .reduce((a, b) => (a && !isNewer(b, a) ? a : b), null);
  const damaged = lines.length !== 1 || !version;
  if (lines.length === 1 && !body.trim()) return { state: 'edited', version, damaged, cut: true };
  if (body.trim() === norm(source).trim()) return { state: 'current', version, damaged };
  if (matching.length) return { state: version && (!own || isNewer(version, own)) ? 'newer' : 'stale', version, damaged };
  return { state: lines.length || TITLE.test(body) ? 'edited' : 'foreign', version, damaged };
}

/**
 * The state of the workspace's copy, with the core's `source` and version (`own`, null when it can't be read).
 * Throws when a file is there and can't be read, or the core has no rules file.
 */
export function readCoreRules(ws, core) {
  const source = fs.readFileSync(path.join(core, CORE_RULES_SOURCE), 'utf8');
  let own = null;
  try { own = JSON.parse(fs.readFileSync(path.join(core, 'package.json'), 'utf8')).version; } catch { /* not known */ }
  if (typeof own !== 'string' || !VERSION.test(own)) own = null;
  let text = null;
  try {
    text = fs.readFileSync(path.join(ws, CORE_RULES_FILE), 'utf8');
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  return { ...coreRulesState(text, source, own), text, source, own };
}

/** What a newer copy is and what to do, for doctor, setup and the update. */
export const newerCopy = ({ version, own }) => `${CORE_RULES_FILE} is from Dodd ${version}, ${own ? `newer than this Dodd (${own})` : "and this Dodd's own version can't be read"}, so it stays as it is`;
