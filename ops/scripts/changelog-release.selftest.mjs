#!/usr/bin/env node
// Self-test for the release side of changelog fragments: sorting, merged upgrade
// steps, the assembly against a fixture CHANGELOG.md (in the format upgrade.mjs
// reads), and the release page's PR mapping (lib/release-notes.mjs, releasePrs).
// The format and the PR gate are in changelog-fragments.selftest.mjs. No network.
//
//   node ops/scripts/changelog-release.selftest.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { addBullets, assembleRelease, fragmentBullet, mergeSteps, sortFragments } from './lib/changelog-fragments.mjs';
import { collectUpgradeNotes, sections, sectionsBetween, upgradeNotes, upgradeSteps } from './lib/changelog.mjs';
import { releaseNotes, releasePrs } from './lib/release-notes.mjs';

let passed = 0;
let failed = 0;
const check = (name, cond, detail = '') => {
  if (cond) passed++;
  else {
    failed++;
    console.log(`FAIL ${name}${detail ? `\n     ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`);
  }
};
const frag = (type, summary, body = '') => `---\ntype: ${type}\nsummary: ${summary}\n---\n${body}`;

// ---------- sorting, bullets, merged steps
const fs3 = [{ file: 'b.md', type: 'Fixed' }, { file: 'z.md', type: 'Added' }, { file: 'a.md', type: 'Fixed' }, { file: 'c.md', type: 'Removed' }, { file: 'd.md', type: 'Security' }, { file: 'e.md', type: 'Changed' }];
check('sortFragments: by type (Added, Changed, Fixed, Security, Removed), then file name', sortFragments(fs3).map((f) => f.file).join() === 'z.md,e.md,a.md,b.md,d.md,c.md');
check('fragmentBullet is the CHANGELOG line', fragmentBullet({ type: 'Fixed', summary: 'A — b.' }) === '- **Fixed:** A — b.');
check('mergeSteps: None. without steps; entries by label then input order; a continuation stays with its bullet',
  mergeSteps([[], []]) === 'None.' && mergeSteps([[{ label: 'After', text: 'a1' }, { label: 'Before', text: 'b1\n  more' }], [{ label: 'After', text: 'a2' }, { label: 'Verify', text: 'v' }]]) ===
    '- **Before:** b1\n  more\n- **After:** a1\n- **After:** a2\n- **Verify:** v');
check('addBullets: before the first ### part, after the lead; an empty section; the last section; CRLF',
  addBullets('## 1.0.0 (d)\n\n- old.\n\n### Upgrade notes\n\nNone.\n\n## 0.9.0 (c)\n', '1.0.0', ['- n.']) === '## 1.0.0 (d)\n\n- old.\n\n- n.\n\n### Upgrade notes\n\nNone.\n\n## 0.9.0 (c)\n' &&
  addBullets('## 1.0.0 (d)\n\n## 0.9.0 (c)\n', '1.0.0', ['- n.']) === '## 1.0.0 (d)\n\n- n.\n\n## 0.9.0 (c)\n' && addBullets('## 1.0.0 (d)\n', '1.0.0', ['- n.']) === '## 1.0.0 (d)\n\n- n.\n' &&
  addBullets('## 1.0.0 (d)\r\n\r\n- old.\r\n', '1.0.0', ['- n.']) === '## 1.0.0 (d)\r\n\r\n- old.\r\n\r\n- n.\r\n');

// ---------- release assembly against a fixture
const CHANGELOG = '# Changelog\n\nIntro.\n\n## Unreleased\n\n- **Added:** Old style — a line an earlier PR put here.\n\n## 0.1.0 (2026-01-01)\n\n- First.\n';
const LEGACY = '# Dodd core, unreleased\n\n<One-paragraph summary.>\n\n## What changed\n\n- Added: the old way, in detail.\n\n## Upgrade steps\n\n- **After** restart the dashboard.\n- **Verify:** doctor.\n';
const FRAGS = [
  { file: 'changelog/unreleased/2026-12-09-b-fix.md', text: frag('Fixed', '"B fix — it works."', '\n## What changed\nB in detail.\n\n## Upgrade steps\n- **Before:** stop jobs.\n- **After:** restart again.\n') },
  { file: 'changelog/unreleased/2026-12-09-a-add.md', text: frag('Added', '"A add — new."') },
  { file: 'changelog/unreleased/2026-12-08-c-fix.md', text: frag('Fixed', '"C fix — also."', '\n## Upgrade steps\nNone.\n') },
];
const run = assembleRelease({ changelog: CHANGELOG, version: '0.2.0', date: '2026-12-10', fragments: FRAGS, legacy: LEGACY, url: 'https://x/blob/v0.2.0/changelog/0.2.0.md' });
check('assembleRelease: no problems', run.problems.length === 0, run.problems);
const EXPECT_LOG = '# Changelog\n\nIntro.\n\n## Unreleased\n\n## 0.2.0 (2026-12-10)\n\n- **Added:** Old style — a line an earlier PR put here.\n\n' +
  '- **Added:** A add — new.\n- **Fixed:** C fix — also.\n- **Fixed:** B fix — it works.\n\n' +
  '### Upgrade notes\n\nSee [`changelog/0.2.0.md`](https://x/blob/v0.2.0/changelog/0.2.0.md) for the steps (Before, Automatic, After, Optional, Verify).\n\n## 0.1.0 (2026-01-01)\n\n- First.\n';
check('assembleRelease: CHANGELOG.md keeps the old lines, adds the sorted bullets and the upgrade-notes pointer', run.changelog === EXPECT_LOG, run.changelog);
const EXPECT_FILE = '# Dodd core 0.2.0 (2026-12-10)\n\n3 changes: 1 added, 2 fixed.\n\n## What changed\n\n- Added: the old way, in detail.\n\n- A add — new.\n\n- C fix — also.\n\nB in detail.\n\n## Upgrade steps\n\n' +
  '- **Before:** stop jobs.\n- **After:** restart the dashboard.\n- **After:** restart again.\n- **Verify:** doctor.\n';
check('assembleRelease: changelog/<version>.md has the old file\'s details, then each fragment\'s; steps merged by label (the old unlabelled colon is read)', run.releaseText === EXPECT_FILE, run.releaseText);
// What the installs read today.
const log = sections(run.changelog);
check('downstream: upgrade.mjs reads the section, its pointer and the steps from the file',
  log[1].version === '0.2.0' && log[1].date === '2026-12-10' && /^See \[`changelog\/0\.2\.0\.md`\]/.test(upgradeNotes(log[1].body)) && upgradeSteps(run.releaseText) === run.steps &&
  collectUpgradeNotes(sectionsBetween(run.changelog, '0.1.0', '0.2.0'), { readFile: () => run.releaseText })[0].notes === run.steps, log[1]);
const page = releaseNotes({ version: '0.2.0', body: log[1].body, steps: run.steps, prs: [{ number: 5, lines: ['- **Fixed:** B fix — it works.'] }, { number: 4, lines: ['- **Added:** A add — new.'] }] });
check('downstream: the release page groups the entries and numbers the PRs by the fragment line',
  page.includes('**Added**\n- Old style\n- A add (#4)') && page.includes('**Fixed**\n- C fix\n- B fix (#5)'), page);
const typed = releaseNotes({ version: '0.2.0', body: '- **Security:** Token check — closed.\n- **Removed:** Old flag — gone.\n- **Added:** New — here.\n' });
check('release page: Security entries read as Fixed and Removed as Changed', typed.includes('**Added**\n- New\n\n**Changed**\n- Old flag\n\n**Fixed**\n- Token check\n'), typed);
const none = assembleRelease({ changelog: CHANGELOG, version: '0.2.0', date: '2026-12-10', fragments: [FRAGS[1]], legacy: null });
check('assembleRelease: no steps anywhere gives None. and the None. pointer; no old file is needed; a placeholder-only old file adds nothing',
  none.steps === 'None.' && none.releaseText.endsWith('## Upgrade steps\n\nNone.\n') && none.changelog.includes('### Upgrade notes\n\nNone.\n') && none.releaseText.startsWith('# Dodd core 0.2.0 (2026-12-10)\n\n1 change: 1 added.\n\n## What changed\n\n- A add — new.\n') &&
  assembleRelease({ changelog: CHANGELOG, version: '0.2.0', date: 'd', fragments: [FRAGS[1]], legacy: '# x\n\n<One-paragraph summary.>\n\n## What changed\n\n<Details.>\n\n## Upgrade steps\n\n- **Before:** ...\n' }).releaseText === none.releaseText.replace('2026-12-10', 'd'));
const hashed = assembleRelease({ changelog: CHANGELOG, version: '0.2.0', date: 'd', fragments: [{ file: 'changelog/unreleased/2026-12-09-h.md', text: frag('Fixed', '"Fix it (see #12) — now."') }], legacy: null });
check('assembleRelease: a quoted summary with "#" keeps its whole text in the CHANGELOG line', hashed.changelog.includes('- **Fixed:** Fix it (see #12) — now.\n'), hashed.problems);
const refused = assembleRelease({ changelog: CHANGELOG, version: '0.2.0', date: 'd', fragments: [{ file: 'changelog/unreleased/2026-12-09-x.md', text: frag('Nope', 'x') }, FRAGS[1]], legacy: null });
check('assembleRelease: an invalid fragment is refused by name, with no output', refused.problems.length === 1 && /x\.md: type "Nope"/.test(refused.problems[0]) && !refused.changelog, refused);
check('assembleRelease: old steps with unlabelled prose are refused, not dropped', /outside the labelled bullets/.test(assembleRelease({ changelog: CHANGELOG, version: '0.2.0', date: 'd', fragments: [FRAGS[1]], legacy: '## Upgrade steps\n\nRestart it.\n' }).problems.join()));

// ---------- the PR mapping, in a temporary repo
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-fragments-'));
const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', DODD_NO_BROWSER: '1' };
const git = (...a) => execFileSync('git', a, { cwd: tmp, encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'] });
const put = (rel, text) => {
  fs.mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true });
  fs.writeFileSync(path.join(tmp, rel), text);
};
try {
  git('init', '-q', '-b', 'stage');
  put('CHANGELOG.md', CHANGELOG);
  put('apps/a.ts', '1\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'init');
  // A merged PR that added a fragment, one that added a CHANGELOG line, one with neither.
  const merge = (n, name, files) => {
    git('switch', '-q', '-C', name, 'stage');
    for (const [rel, text] of Object.entries(files)) put(rel, text);
    git('add', '-A');
    git('commit', '-q', '-m', name);
    git('switch', '-q', 'stage');
    git('merge', '-q', '--no-ff', name, '-m', `Merge pull request #${n} from o/${name}`);
  };
  merge(7, 'frag', { 'changelog/unreleased/2026-12-09-b.md': frag('Fixed', '"B fix — it works."'), 'apps/a.ts': '3\n' });
  merge(8, 'old', { 'CHANGELOG.md': CHANGELOG.replace('## Unreleased\n', '## Unreleased\n\n- **Fixed:** Old way — a PR opened before.\n') });
  merge(9, 'none', { 'docs/b.md': 'x\n' });
  const prs = releasePrs((...a) => { try { return git(...a); } catch { return null; } }, { from: null, to: 'stage' });
  const byNumber = Object.fromEntries(prs.prs.map((p) => [p.number, p.lines]));
  check('releasePrs: a PR\'s lines come from the fragment it added, and still from a CHANGELOG line (the old path); neither gives none',
    byNumber[7]?.join() === '- **Fixed:** B fix — it works.' && byNumber[8]?.join() === '- **Fixed:** Old way — a PR opened before.' && byNumber[9]?.length === 0, byNumber);
  const rendered = releaseNotes({ version: '0.2.0', body: '- **Fixed:** B fix — it works.\n- **Fixed:** Old way — a PR opened before.\n', prs: prs.prs });
  check('releasePrs: the page numbers each entry by its PR', rendered.includes('- B fix (#7)') && rendered.includes('- Old way (#8)'), rendered);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(`${passed}/${passed + failed} changelog release checks passed`);
process.exit(failed ? 1 : 0);
