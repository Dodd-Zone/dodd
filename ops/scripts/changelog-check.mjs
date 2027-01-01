#!/usr/bin/env node
// CI gate for pull requests: a change to code that ships to other installs
// (lib/changelog.mjs SHIPPED: apps/, packages/, services/, plugins/, modules/,
// migrations/, ops/, templates/, CLAUDE.core.md) must add a changelog fragment,
// changelog/unreleased/<YYYY-MM-DD>-<slug>.md with a known `type` and a non-empty
// `summary` (changelog/unreleased/README.md). Docs-only and CI-only changes pass.
// Any fragment a PR adds, edits or renames must be valid, shipped change or not,
// since a bad one would stop the release; only an added one counts as the PR's own
// entry (an edit or a pure rename of an old fragment does not). A PR that adds a
// fragment and a line under "## Unreleased" gets a warning (listed twice at
// release). Transition: a PR that adds no fragment but a line under
// "## Unreleased" in CHANGELOG.md (the old convention) still passes, with a
// warning to use a fragment. Old-style lines without an "**Added:**" /
// "**Changed:**" / "**Fixed:**" tag get a warning, never a failure.
//
//   node ops/scripts/changelog-check.mjs --base <ref>      # compares <ref>...HEAD
//
// SKIP=true (CI sets it from the PR label skip-changelog) passes a shipped change
// with no entry, with a note, for the rare change no install needs to hear about.
// Exit 0 pass, 1 missing or invalid, 2 usage.
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { FRAGMENT_DIR, isFragmentPath, parseFragment } from './lib/changelog-fragments.mjs';
import { UNRELEASED_FILE, sections, shippedChanges, unreleasedAdded } from './lib/changelog.mjs';
import { untaggedBullets } from './lib/release-notes.mjs';
import { onlyFromPath } from '../../packages/core-lib/src/program-paths.mjs';

onlyFromPath(); // git and the like come from PATH, never from the folder this runs in

const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const argv = process.argv.slice(2);
const i = argv.indexOf('--base');
const base = i >= 0 ? argv[i + 1] : undefined;
if (!base) {
  console.error('changelog-check: pass --base <ref>');
  process.exit(2);
}
const git = (...a) => execFileSync('git', a, { cwd: CORE, encoding: 'utf8', maxBuffer: 1 << 26 });
const show = (ref, file = 'CHANGELOG.md') => {
  try {
    return git('show', `${ref}:${file}`);
  } catch {
    return '';
  }
};

let files;
let changes;
try {
  files = git('diff', '--name-only', `${base}...HEAD`).split('\n').filter(Boolean);
  // Added, modified and (pure) renamed files; a deleted file is never read. Only an
  // added fragment counts as this PR's entry: a rename or an edit of an old one is not.
  changes = git('diff', '--name-status', '--find-renames=100%', `${base}...HEAD`).split('\n').filter(Boolean).map((l) => l.split('\t'));
} catch (e) {
  console.error(`changelog-check: cannot diff ${base}...HEAD (${e.message.split('\n')[0]}); the checkout needs full history (fetch-depth: 0)`);
  process.exit(2);
}
const touched = changes.filter(([s]) => /^[AMR]/.test(s)).map((c) => ({ status: c[0][0], file: c[c.length - 1] })).filter((c) => isFragmentPath(c.file));
const parsed = touched.map((c) => ({ ...parseFragment(show('HEAD', c.file), c.file), status: c.status }));
const fragments = parsed.filter((f) => f.status === 'A');
const problems = parsed.flatMap((f) => f.problems);
if (problems.length) {
  console.log(`changelog-check: ${problems.length} problem(s) in the changelog fragment(s) this change adds or edits:`);
  for (const p of problems) console.log(`  ${p}`);
  console.log(`Fix them (${FRAGMENT_DIR}/README.md has the format).`);
  process.exit(1);
}
const shipped = shippedChanges(files);
if (!shipped.length) {
  console.log(`changelog-check: ${files.length} changed file(s), none that ships: no entry needed${fragments.length ? ` (${fragments.length} fragment(s) added, valid)` : ''}.`);
  process.exit(0);
}
const legacy = unreleasedAdded(show(base), show('HEAD'));
if (fragments.length) {
  console.log(`changelog-check: ${shipped.length} shipped file(s) changed; ${fragments.length} valid changelog fragment(s) added. ok`);
  if (legacy.length) console.log(`changelog-check: warning: this change also adds ${legacy.length} line(s) under "## Unreleased" in CHANGELOG.md; the release writes the fragment as well, so the change would be listed twice. Remove the CHANGELOG.md line(s) and keep the fragment.`);
  process.exit(0);
}
if (legacy.length) {
  console.log(`changelog-check: ${shipped.length} shipped file(s) changed; "## Unreleased" gains ${legacy.length} line(s). ok`);
  console.log(`changelog-check: warning: CHANGELOG.md and ${UNRELEASED_FILE} are no longer edited by a PR: add a fragment ${FRAGMENT_DIR}/<YYYY-MM-DD>-<slug>.md instead (${FRAGMENT_DIR}/README.md). This line is accepted while PRs opened before the change finish.`);
  const untagged = untaggedBullets(legacy, sections(show('HEAD')).find((s) => s.unreleased)?.body ?? '');
  if (untagged.length) {
    console.log(`changelog-check: warning: ${untagged.length} new line(s) without a tag, shown as "Changed" with their first sentence on the release page:`);
    for (const l of untagged.slice(0, 5)) console.log(`  ${l.length > 100 ? `${l.slice(0, 99)}…` : l}`);
    console.log('  Start each with "- **Added:**", "- **Changed:**" or "- **Fixed:**", then a short title and " — " (docs/shipping.md, "Release notes").');
  }
  process.exit(0);
}
if (String(process.env.SKIP) === 'true') {
  console.log(`changelog-check: ${shipped.length} shipped file(s) changed, no changelog fragment, skipped by the skip-changelog label.`);
  process.exit(0);
}
console.log(`changelog-check: ${shipped.length} shipped file(s) changed, for example:\n${shipped.slice(0, 5).map((f) => `  ${f}`).join('\n')}`);
console.log(`but the change adds no changelog fragment. Add ${FRAGMENT_DIR}/<YYYY-MM-DD>-<slug>.md (${FRAGMENT_DIR}/README.md, docs/shipping.md, "The life of a core change"),`);
console.log('or label the PR skip-changelog if no install needs to hear about it.');
process.exit(1);
