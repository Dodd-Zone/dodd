// CHANGELOG.md and version helpers shared by release.mjs and upgrade.mjs.
//
// The changelog is a list of "## <name>" sections, newest first:
//   ## Unreleased            (or "## Unreleased (0.2.0)": the version it is heading for)
//   ## 0.2.0 (2026-10-25)
// Each version section may hold an "### Upgrade notes" subsection: what an
// existing install must do by hand.

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;

export function parseVersion(v) {
  const m = SEMVER.exec(String(v).replace(/^v/, ''));
  return m ? m.slice(1).map(Number) : null;
}

/** -1, 0 or 1. */
export function compareVersions(a, b) {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) throw new Error(`not a version: ${!x ? a : b}`);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}

/**
 * Whether a version meets a range: space-separated comparators, all of which must
 * hold, such as ">=0.3.0" or ">=0.3.0 <0.5.0" (operators >=, >, <=, <, =).
 * Twin of satisfiesRange in packages/core-lib/src/version.mjs; keep the two in step.
 */
export function satisfies(version, range) {
  const parts = String(range).trim().split(/\s+/).filter(Boolean);
  if (!parts.length) throw new Error('empty version range');
  return parts.every((p) => {
    const m = /^(>=|<=|>|<|=)?v?(\d+\.\d+\.\d+)$/.exec(p);
    if (!m) throw new Error(`not a version comparator: ${p} (use >=, >, <=, <, = and x.y.z)`);
    const c = compareVersions(version, m[2]);
    return { '>=': c >= 0, '>': c > 0, '<=': c <= 0, '<': c < 0, '=': c === 0 }[m[1] || '='];
  });
}

/** Sections in file order: { heading, unreleased, version, date, body }. */
export function sections(text) {
  const lines = text.split(/\r?\n/);
  const out = [];
  let cur = null;
  for (const line of lines) {
    const h = /^## (.+?)\s*$/.exec(line);
    if (h) {
      const u = /^Unreleased(?:\s*\((\d+\.\d+\.\d+)\))?$/i.exec(h[1]);
      const v = /^v?(\d+\.\d+\.\d+)(?:\s*\(([^)]*)\))?$/.exec(h[1]);
      cur = { heading: h[1], unreleased: !!u, version: u ? u[1] || null : v ? v[1] : null, date: v ? v[2] || null : null, lines: [] };
      out.push(cur);
    } else if (cur) cur.lines.push(line);
  }
  return out.map(({ lines: l, ...s }) => ({ ...s, body: l.join('\n').trim() }));
}

/** The released sections newer than `from` and up to `to`, newest first. */
export function sectionsBetween(text, from, to) {
  return sections(text).filter((s) => !s.unreleased && s.version && compareVersions(s.version, from) > 0 && compareVersions(s.version, to) <= 0);
}

/** The "### Upgrade notes" part of a section body, or ''. */
export function upgradeNotes(body) {
  const m = /^### Upgrade notes\s*$([\s\S]*?)(?=^### |(?![\s\S]))/m.exec(body);
  return m ? m[1].trim() : '';
}

/** Paths that ship to other installs: a change under one needs a changelog line. */
export const SHIPPED = ['apps/', 'packages/', 'services/', 'plugins/', 'modules/', 'migrations/', 'ops/', 'templates/', 'CLAUDE.core.md'];

/** The changed paths that need a changelog line (docs, CI and the changelog itself do not). */
export function shippedChanges(files) {
  return files.filter((f) => SHIPPED.some((p) => (p.endsWith('/') ? f.startsWith(p) : f === p)));
}

/** Lines the head's "## Unreleased" body has that the base's does not (what this change adds). */
export function unreleasedAdded(baseText, headText) {
  const body = (t) => sections(t ?? '').find((s) => s.unreleased)?.body ?? '';
  const before = new Set(body(baseText).split(/\r?\n/).map((l) => l.trim()));
  return body(headText).split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !before.has(l) && !/^#+\s/.test(l));
}

/** Today as YYYY-MM-DD on this PC's clock (not UTC, which is a day off for part of each day east or west of it). */
export function localDate(d = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// ------------------------------------------------------------ changelog/ files
// Each release has a file changelog/<version>.md (docs/shipping.md, "Upgrade
// notes for other installs"): a "# <name> <version> (<date>)" heading, a summary,
// "## What changed" and "## Upgrade steps" (bullets Before, Automatic, After,
// Optional, Verify, or "None."). Work in progress goes in changelog/unreleased.md;
// release.mjs --prepare renames it to the version's file. CHANGELOG.md keeps the
// one-liners and, as each version's last block, an "### Upgrade notes" pointer to
// the file: that block is what an older upgrade.mjs prints.

export const CHANGELOG_DIR = 'changelog';
export const UNRELEASED_FILE = `${CHANGELOG_DIR}/unreleased.md`;
export const TEMPLATE_FILE = `${CHANGELOG_DIR}/_template.md`;
export const STEP_LABELS = ['Before', 'Automatic', 'After', 'Optional', 'Verify'];

/** The release file of `version`, relative to the repo root. */
export const releaseFile = (version) => `${CHANGELOG_DIR}/${version}.md`;

/** The "## Upgrade steps" part of a changelog/ file (up to the next "## " heading), or null when there is none. */
export function upgradeSteps(text) {
  const m = /^## Upgrade steps[ \t]*\r?$([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(String(text ?? ''));
  return m ? m[1].trim() : null;
}

/**
 * Whether upgrade steps say nothing yet: blank once HTML comments are removed,
 * or only label bullets with no text or the template's "...". "None." is filled.
 */
export function stepsUnfilled(steps) {
  const lines = String(steps ?? '').replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return lines.every((l) => /^[-*]\s+(\*\*[A-Za-z]+:\*\*)?\s*(\.\.\.|…)?\s*$/.test(l));
}

/** Why a release cannot go out without its upgrade steps, or null. `text` is changelog/unreleased.md (null when missing). */
export function stepsProblem(text, file = UNRELEASED_FILE) {
  const shape = `the five labels Before, Automatic, After, Optional, Verify as bullets (\`- **Before:** ...\`), or just \`None.\` when an install has nothing to do (docs/shipping.md, "Upgrade notes for other installs")`;
  if (text == null) return `${file} is missing: copy ${TEMPLATE_FILE} there and write what changed and its "## Upgrade steps": ${shape}`;
  const steps = upgradeSteps(text);
  if (steps === null) return `${file} has no "## Upgrade steps" section: add it, with ${shape}`;
  if (stepsUnfilled(steps)) return `the "## Upgrade steps" of ${file} are empty: write ${shape}`;
  return null;
}

/** Warnings (never refusals) about the five-label shape: missing labels, or labels out of order. */
export function stepsShapeWarnings(steps) {
  const s = String(steps ?? '').trim();
  if (s === 'None.') return [];
  const found = [...s.matchAll(/^[-*]\s+\*\*([A-Za-z]+):\*\*/gm)].map((m) => m[1]);
  const out = [];
  const missing = STEP_LABELS.filter((l) => !found.includes(l));
  if (missing.length) out.push(`no ${missing.map((l) => `**${l}:**`).join(', ')} bullet`);
  const known = found.filter((l) => STEP_LABELS.includes(l));
  if (known.some((l, i) => i && STEP_LABELS.indexOf(l) < STEP_LABELS.indexOf(known[i - 1]))) out.push(`labels out of order (${known.join(', ')}; expected ${STEP_LABELS.join(', ')})`);
  return out;
}

/** A changelog/ file's heading set to "# <name> <version> (<date>)" (the first "# " line, or one added on top). */
export function stampRelease(text, { name, version, date }) {
  return stampHeading(String(text ?? ''), `# ${name} ${version} (${date})`);
}

/** A fresh changelog/unreleased.md: the template's text, with the heading "# <name>, unreleased" and empty upgrade steps. */
export function freshUnreleased(template, name) {
  const eol = /\r\n/.test(template ?? '') ? '\r\n' : '\n';
  const t = template && /^## Upgrade steps/m.test(template)
    ? template
    : ['# <name> <version> (<date>)', '', '<One-paragraph summary.>', '', '## What changed', '', '## Upgrade steps', ''].join('\n');
  const steps = '<!-- Before, Automatic, After, Optional, Verify as bullets, or None. (docs/shipping.md, "Upgrade notes for other installs") -->';
  return stampHeading(t, `# ${name}, unreleased`)
    .replace(/^## What changed[ \t]*\r?$[\s\S]*?(?=^## Upgrade steps)/m, `## What changed${eol}${eol}`)
    .replace(/^## Upgrade steps[ \t]*\r?$[\s\S]*$/m, `## Upgrade steps${eol}${eol}${steps}${eol}`)
    .replace(/\r?\n/g, eol);
}

const stampHeading = (t, head) => (/^# .*$/m.test(t) ? t.replace(/^# .*$/m, head) : `${head}\n\n${t}`);

/**
 * The upgrade steps of each released version in `between` (CHANGELOG sections,
 * from sectionsBetween): its changelog/<v>.md "## Upgrade steps" when `readFile(v)`
 * returns the file (read at the target tag, which holds every older file too),
 * else the section's "### Upgrade notes" block. Versions with nothing to do
 * ("None." or no block) are left out. [{ version, label, notes, source }].
 */
export function collectUpgradeNotes(between, { label = (v) => v, readFile = () => null } = {}) {
  const out = [];
  for (const s of between) {
    const file = readFile(s.version);
    const fromFile = file == null ? null : upgradeSteps(file);
    const notes = fromFile !== null && !stepsUnfilled(fromFile) ? fromFile : upgradeNotes(s.body);
    if (!notes || notes.trim() === 'None.') continue;
    out.push({ version: s.version, label: label(s.version), notes, source: fromFile !== null && notes === fromFile ? releaseFile(s.version) : 'CHANGELOG.md' });
  }
  return out;
}

/** The CHANGELOG pointer block for a version whose steps are `steps`, linking `url`. */
export function pointerBlock(version, steps, url) {
  if (String(steps ?? '').trim() === 'None.') return '### Upgrade notes\n\nNone.';
  const file = releaseFile(version);
  return `### Upgrade notes\n\nSee ${url ? `[\`${file}\`](${url})` : `\`${file}\``} for the steps (Before, Automatic, After, Optional, Verify).`;
}

/**
 * `text` (CHANGELOG.md) with `block` as the last part of the "## <version>" section,
 * unless that section already has an "### Upgrade notes" block. Keeps CRLF.
 */
export function withPointer(text, version, block) {
  const eol = /\r\n/.test(text) ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => new RegExp(`^## v?${version.replace(/\./g, '\\.')}(\\s|$)`).test(l));
  if (start < 0) throw new Error(`CHANGELOG.md has no "## ${version}" section`);
  let end = lines.findIndex((l, i) => i > start && /^## /.test(l));
  if (end < 0) end = lines.length;
  if (lines.slice(start + 1, end).some((l) => /^### Upgrade notes\s*$/.test(l))) return text;
  let last = end;
  while (last > start + 1 && !lines[last - 1].trim()) last--;
  const insert = ['', ...block.split('\n'), ...(end < lines.length || /\n$/.test(text) ? [''] : [])];
  return [...lines.slice(0, last), ...insert, ...lines.slice(end)].join(eol);
}

/** Turn the Unreleased section into `version` (dated `date`) and open a new empty one. */
export function cutRelease(text, version, date) {
  // [ \t]*, not \s*: \s would also take the blank line that follows the heading.
  const re = /^## Unreleased(?:[ \t]*\(\d+\.\d+\.\d+\))?[ \t]*$/m;
  if (!re.test(text)) throw new Error('CHANGELOG.md has no "## Unreleased" section');
  return text.replace(re, `## Unreleased\n\n## ${version} (${date})`);
}
