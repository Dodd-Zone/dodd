// Changelog fragments: one file per PR under changelog/unreleased/, so parallel
// PRs never edit the same lines of CHANGELOG.md (changelog/unreleased/README.md
// has the format; docs/shipping.md, "Changelog fragments", the flow).
// changelog-check.mjs validates a PR's fragments; release.mjs --prepare folds
// them into CHANGELOG.md and changelog/<version>.md in the format upgrade.mjs and
// publish-release.mjs already read.
import fs from 'node:fs';
import path from 'node:path';
import { CHANGELOG_DIR, STEP_LABELS, cutRelease, pointerBlock, stepsUnfilled, upgradeSteps, withPointer } from './changelog.mjs';

export const FRAGMENT_DIR = `${CHANGELOG_DIR}/unreleased`;
export const FRAGMENT_TYPES = ['Added', 'Changed', 'Fixed', 'Security', 'Removed'];

/** Whether `file` (repo-relative) is a fragment: a .md directly in changelog/unreleased/, not its README or template. */
export function isFragmentPath(file) {
  const m = /^changelog\/unreleased\/([^/]+\.md)$/.exec(String(file).replace(/\\/g, '/'));
  return !!m && m[1] !== 'README.md' && m[1] !== '_template.md';
}

/** A fragment's file name: <YYYY-MM-DD>-<slug>.md, the slug lower-case letters, digits and hyphens. */
export const FRAGMENT_NAME = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])-[a-z0-9][a-z0-9-]*\.md$/;

const stripComments = (t) => String(t ?? '').replace(/<!--[\s\S]*?-->/g, '');
/** A "## <name>" section of the old changelog/unreleased.md (free-form, not a fragment), or null. */
const section = (text, name) => {
  const m = new RegExp(`^## ${name}[ \\t]*$([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, 'mi').exec(text);
  return m ? stripComments(m[1]).trim() : null;
};

/**
 * A frontmatter value: a quoted one is unquoted (a comment after the closing quote
 * is dropped); a bare one ends at a " #" (YAML reads it as a comment), reported as
 * `hash` so a summary like "Fix it (see #12)" is refused rather than cut short.
 */
function scalar(raw) {
  const v = raw.trim();
  const dq = /^"((?:[^"\\]|\\.)*)"\s*(?:#.*)?$/.exec(v);
  if (dq) {
    try {
      return { value: JSON.parse(`"${dq[1]}"`), hash: false };
    } catch {
      return { value: dq[1], hash: false };
    }
  }
  const sq = /^'((?:[^']|'')*)'\s*(?:#.*)?$/.exec(v);
  if (sq) return { value: sq[1].replace(/''/g, "'"), hash: false };
  return { value: v.replace(/(^|\s)#.*$/, '').trim(), hash: /(^|\s)#/.test(v) };
}

/**
 * The text of "## What changed" and "## Upgrade steps" (any letter case) from a
 * fragment's body. Code fences are skipped, so a "## " line inside one stays text.
 * Any other "#" or "##" heading, a "### Upgrade steps" lookalike, text before the
 * first heading and a repeated heading are problems: their content would be lost.
 */
function splitBody(body, file, problems) {
  const got = {};
  let cur = null;
  let fence = null;
  let loose = false;
  for (const line of stripComments(body).split('\n')) {
    const f = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (f) {
      if (!fence) fence = { ch: f[1][0], n: f[1].length };
      else if (f[1][0] === fence.ch && f[1].length >= fence.n && !f[2].trim()) fence = null;
    } else if (!fence) {
      const known = /^## (what changed|upgrade steps)[ \t]*$/i.exec(line);
      const h = /^(#{1,2})(?!#)([ \t]*)(.*)$/.exec(line);
      if (known) {
        cur = known[1].toLowerCase();
        if (got[cur]) problems.push(`${file}: "## ${known[1]}" appears twice`);
        got[cur] ??= [];
        continue;
      }
      if ((h && ((h[2] && h[3].trim()) || /^(what changed|upgrade)/i.test(h[3]))) || /^#{3,6}[ \t]*(what changed|upgrade (steps|notes))[ \t]*:?[ \t]*$/i.test(line)) {
        problems.push(`${file}: the heading "${line.trim().slice(0, 40)}" is not read; a fragment has only "## What changed" and "## Upgrade steps" (any letter case, exactly that text)`);
        cur = '(ignored)';
        got[cur] ??= [];
        continue;
      }
    }
    if (cur) got[cur].push(line);
    else if (line.trim()) loose = true;
  }
  if (loose) problems.push(`${file}: text before the first "## " heading is not read; put it under "## What changed"`);
  return { what: (got['what changed'] ?? []).join('\n').trim(), steps: (got['upgrade steps'] ?? []).join('\n').trim() };
}

/** The "- **Label:** text" entries of an upgrade-steps block (continuation lines kept) and any text outside them. */
export function parseStepEntries(steps) {
  const entries = [];
  const stray = [];
  let cur = null;
  for (const line of stripComments(steps).split(/\r?\n/)) {
    const b = /^[-*]\s+\*\*([A-Za-z]+):?\*\*:?[ \t]*(.*)$/.exec(line);
    if (b) {
      cur = { label: b[1], lines: [b[2]] };
      entries.push(cur);
    } else if (cur) cur.lines.push(line);
    else if (line.trim()) stray.push(line.trim());
  }
  return {
    entries: entries.map((e) => ({ label: e.label, text: e.lines.join('\n').replace(/\s+$/, '') })).filter((e) => !/^(\.\.\.|…|none\.?)?$/i.test(e.text.trim())),
    stray,
  };
}

/** A fragment: { file, type, summary, what, steps (entries), problems }. */
export function parseFragment(text, file = 'fragment') {
  const out = { file, type: null, summary: '', what: '', steps: [], problems: [] };
  const src = String(text ?? '').replace(/^\s+/, '').replace(/\r\n/g, '\n'); // \s also takes a BOM
  const m = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n([\s\S]*))?$/.exec(src);
  if (!m) {
    out.problems.push(`${file}: no frontmatter; start the file with "---", then "type:" and "summary:", then "---"`);
    return out;
  }
  const base = String(file).replace(/\\/g, '/').split('/').pop();
  if (!FRAGMENT_NAME.test(base)) out.problems.push(`${file}: the file name must be <YYYY-MM-DD>-<slug>.md, the slug lower-case letters, digits and hyphens`);
  const fm = {};
  for (const line of m[1].split('\n')) {
    const kv = /^([A-Za-z_-]+)\s*:\s*(.*)$/.exec(line);
    if (kv) fm[kv[1]] = scalar(kv[2]);
  }
  const type = fm.type?.value;
  const summary = fm.summary?.value ?? '';
  if (!FRAGMENT_TYPES.includes(type)) out.problems.push(`${file}: type ${type ? `"${type}"` : 'is missing; it'} must be one of ${FRAGMENT_TYPES.join(', ')}`);
  else out.type = type;
  if (fm.summary?.hash) out.problems.push(`${file}: the summary has a " #" in an unquoted value, which YAML reads as a comment (it would be cut there); put the whole summary in double quotes`);
  else if (!summary || /^[>|][+-]?$/.test(summary)) out.problems.push(`${file}: summary ${summary ? 'must be one line of text' : 'is missing or empty; write one line of what changed for an install'}`);
  else if (/^<[^>]*>$|^(\.{3}|…|todo|tbd)$/i.test(summary)) out.problems.push(`${file}: the summary "${summary}" is a placeholder; write what changed for an install`);
  else out.summary = summary;
  const { what, steps } = splitBody(m[2] ?? '', file, out.problems);
  out.what = what;
  if (steps && steps !== 'None.' && !stepsUnfilled(steps)) {
    const { entries, stray } = parseStepEntries(steps);
    if (stray.length) out.problems.push(`${file}: "## Upgrade steps" has text outside the labelled bullets (${stray[0].slice(0, 40)}...); use "- **Before:** ...", or "None."`);
    for (const e of entries) if (!STEP_LABELS.includes(e.label)) out.problems.push(`${file}: upgrade step label "${e.label}" is not one of ${STEP_LABELS.join(', ')}`);
    out.steps = entries;
  }
  return out;
}

/** Fragments by type (the order of FRAGMENT_TYPES), then file name. */
export function sortFragments(list) {
  const rank = (t) => (FRAGMENT_TYPES.includes(t) ? FRAGMENT_TYPES.indexOf(t) : FRAGMENT_TYPES.length);
  return [...list].sort((a, b) => rank(a.type) - rank(b.type) || (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
}

/** The CHANGELOG line of a fragment (release-notes.mjs maps PRs by this exact line). */
export const fragmentBullet = (f) => `- **${f.type}:** ${f.summary}`;

/** Upgrade-step entry lists merged by label (Before, Automatic, After, Optional, Verify; list order within a label), or "None.".
 *  A step that several fragments repeat word for word (blanks aside) is written once. */
export function mergeSteps(lists) {
  const seen = new Set();
  const all = lists.flat().filter((e) => {
    const key = `${e.label}\0${e.text.trim().replace(/\s+/g, ' ')}`;
    return !seen.has(key) && seen.add(key);
  });
  if (!all.length) return 'None.';
  const rank = (l) => (STEP_LABELS.includes(l) ? STEP_LABELS.indexOf(l) : STEP_LABELS.length);
  return all.map((e, i) => ({ e, i })).sort((a, b) => rank(a.e.label) - rank(b.e.label) || a.i - b.i)
    .map(({ e }) => `- **${e.label}:**${e.text.startsWith('\n') ? '' : ' '}${e.text}`).join('\n');
}

/** `text` (CHANGELOG.md) with `bullets` added to the end of the "## <version>" section's lead, before its first "### " part. */
export function addBullets(text, version, bullets) {
  const eol = /\r\n/.test(text) ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => new RegExp(`^## v?${version.replace(/\./g, '\\.')}(\\s|$)`).test(l));
  if (start < 0) throw new Error(`CHANGELOG.md has no "## ${version}" section`);
  let end = lines.findIndex((l, i) => i > start && /^## /.test(l));
  if (end < 0) end = lines.length;
  let at = lines.findIndex((l, i) => i > start && i < end && /^### /.test(l));
  if (at < 0) at = end;
  while (at > start + 1 && !lines[at - 1].trim()) at--;
  const after = lines.slice(at);
  const sep = after.length && after[0].trim() ? [''] : [];
  return [...lines.slice(0, at), '', ...bullets, ...sep, ...after].join(eol);
}

/** The fragments in a checkout: [{ file, text }] by file name. */
export function listFragments(root) {
  const dir = path.join(root, FRAGMENT_DIR);
  let names = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  return names.filter((n) => isFragmentPath(`${FRAGMENT_DIR}/${n}`)).sort().map((n) => ({ file: `${FRAGMENT_DIR}/${n}`, text: fs.readFileSync(path.join(dir, n), 'utf8') }));
}

const isPlaceholder = (t) => !t || /^<[^>]*>$/.test(t.trim());

/**
 * The release from fragments, folding in what the old convention left behind: the
 * lines already under "## Unreleased" stay in the section, and the old
 * changelog/unreleased.md (`legacy`) joins "## What changed", its summary and its
 * steps. { problems } when a fragment or the old steps are not valid, else
 * { problems: [], changelog, releaseText, steps, count }.
 */
export function assembleRelease({ changelog, version, date, fragments, legacy = null, name = 'Dodd core', url = '' }) {
  const parsed = sortFragments(fragments.map((f) => parseFragment(f.text, f.file)));
  const problems = parsed.flatMap((p) => p.problems);
  let legacySteps = [];
  let legacyWhat = '';
  let legacySummary = '';
  if (legacy !== null) {
    const steps = upgradeSteps(legacy);
    if (steps !== null && !stepsUnfilled(steps) && steps.trim() !== 'None.') {
      const { entries, stray } = parseStepEntries(steps);
      if (stray.length && stray.join() !== 'None.') problems.push(`changelog/unreleased.md: "## Upgrade steps" has text outside the labelled bullets (${stray[0].slice(0, 40)}...); label it or write "None."`);
      legacySteps = entries;
    }
    legacyWhat = section(legacy, 'What changed') ?? '';
    if (isPlaceholder(legacyWhat)) legacyWhat = '';
    legacySummary = stripComments(legacy.replace(/^# .*\n/, '').split(/^## /m)[0]).trim();
    if (isPlaceholder(legacySummary)) legacySummary = '';
  }
  if (problems.length) return { problems };
  const steps = mergeSteps([legacySteps, ...parsed.map((p) => p.steps)]);
  const counts = FRAGMENT_TYPES.map((t) => [t, parsed.filter((p) => p.type === t).length]).filter(([, n]) => n);
  const summary = legacySummary || `${parsed.length} change${parsed.length === 1 ? '' : 's'}: ${counts.map(([t, n]) => `${n} ${t.toLowerCase()}`).join(', ')}.`;
  const what = [...(legacyWhat ? [legacyWhat] : []), ...parsed.map((p) => p.what || `- ${p.summary}`)].join('\n\n');
  const releaseText = `# ${name} ${version} (${date})\n\n${summary}\n\n## What changed\n\n${what}\n\n## Upgrade steps\n\n${steps}\n`;
  const dated = addBullets(cutRelease(changelog, version, date), version, parsed.map(fragmentBullet));
  return { problems: [], changelog: withPointer(dated, version, pointerBlock(version, steps, url)), releaseText, steps, count: parsed.length };
}
