#!/usr/bin/env node
// Self-test for the GitHub release page builder (ops/scripts/lib/release-notes.mjs):
// sample changelog sections (tagged, untagged, legacy prefixes, ### groups, upgrade
// notes, PR numbers), the PR attribution from git subjects, and a temp repo.
//
//   node ops/scripts/release-notes.selftest.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { clip, fallbackSummary, firstSentence, parseEntry, parseSection, prFromSubject, previousTag, releaseNotes, releasePrs, untaggedBullets } from './lib/release-notes.mjs';

let passed = 0;
let failed = 0;
const check = (name, cond, detail = '') => {
  if (cond) passed++;
  else {
    failed++;
    console.log(`FAIL ${name}${detail ? `\n     ${JSON.stringify(detail)}` : ''}`);
  }
};

// ---------- first sentence and clipping
check('firstSentence stops at the first full stop', firstSentence('One thing. Then more.') === 'One thing.');
check('firstSentence ignores dots in versions and code', firstSentence('Bumps to 0.11.0 and `a.b. c` works. Next.') === 'Bumps to 0.11.0 and `a.b. c` works.');
check('firstSentence ignores dots inside parentheses', firstSentence('Runs (see docs. Really.) everywhere. Next.') === 'Runs (see docs. Really.) everywhere.');
check('firstSentence ignores e.g. and i.e.', firstSentence('Picks one, e.g. the first. Next.') === 'Picks one, e.g. the first.');
check('firstSentence without a stop keeps the whole text', firstSentence('No stop here') === 'No stop here');
const long = clip(`word ${'x'.repeat(10)} `.repeat(30), 80);
check('clip cuts at a word boundary with an ellipsis', long.length <= 81 && long.endsWith('…') && !/\s…$/.test(long), long);
check('clip closes an open code span', /`…$/.test(clip(`Start \`${'code '.repeat(40)}\``, 60)), clip(`Start \`${'code '.repeat(40)}\``, 60));

// ---------- entries
let e = parseEntry('**Added:** Model advisor — suggests a model; long prose follows. More.');
check('tagged entry with a title: group and title only', e.group === 'Added' && e.line === 'Model advisor' && e.title === 'Model advisor', e);
e = parseEntry('**Fixed:** the page no longer loops. It used to reload.');
check('tagged entry without a title: first sentence, capitalized', e.group === 'Fixed' && e.line === 'The page no longer loops.', e);
e = parseEntry('**Changed** : nothing');
check('a malformed tag is not a tag', e.group === 'Changed' && e.title === 'Changed', e);
e = parseEntry('Fixed: the Proposals page ran as the wrong account. Details.');
check('legacy "Fixed:" prefix counts as Fixed', e.group === 'Fixed' && e.line === 'The Proposals page ran as the wrong account.', e);
e = parseEntry('Fix: the widget did nothing on Windows. Because.');
check('legacy "Fix:" prefix counts as Fixed', e.group === 'Fixed' && e.line === 'The widget did nothing on Windows.', e);
e = parseEntry('Worktree attention: an open PR counts only when stale. More text.');
check('an untagged line falls back to Changed with its first sentence', e.group === 'Changed' && e.line === 'Worktree attention: an open PR counts only when stale.', e);
e = parseEntry('**Stage release flow (approved 2026-11-08).** `stage` is now the default branch.');
check('a bold lead that is not a tag is the title', e.group === 'Changed' && e.line === 'Stage release flow (approved 2026-11-08)', e);
e = parseEntry('**Added:** Brief line — one line (#72)');
check('an explicit (#NN) is the entry\'s PR and leaves the line', e.prs.join() === '72' && e.line === 'Brief line', e);

// ---------- sections
const TAGGED = [
  'Summary: Finishes the parallel-agent work.',
  '',
  'Highlights:',
  '- **Model advisor:** suggests a better model, never switches.',
  '- **Shorter brief:** one line for worktrees. (#72)',
  '',
  '- **Added:** Model advisor — suggests a model or effort; off with `DODD_MODEL_ADVICE=0`. Long prose about cadence.',
  '- **Changed:** Shorter brief — the worktree sections become one line.',
  '  A wrapped line of the same entry.',
  '  - a sub-bullet that stays in the CHANGELOG',
  '- **Fixed:** Proposals account — no silent fallback to the active account.',
  '',
  '### Upgrade notes',
  '',
  '1. Run the migration.',
  '- not an entry',
].join('\n');
const sec = parseSection(TAGGED);
check('parseSection reads summary, highlights, entries and upgrade notes', sec.summary === 'Finishes the parallel-agent work.' && sec.highlights.length === 2 && sec.entries.length === 3 && sec.upgrade.startsWith('1. Run the migration.'), sec);
check('lines under ### Upgrade notes are not entries', !sec.entries.some((x) => /not an entry/.test(x.line)));
const prs = [
  { number: 72, lines: ['- **Changed:** Shorter brief — the worktree sections become one line.', '- **Fixed:** Proposals account — no silent fallback to the active account.'] },
  { number: 73, lines: ['- **Added:** Model advisor — suggests a model or effort; off with `DODD_MODEL_ADVICE=0`. Long prose about cadence.'] },
];
const page = releaseNotes({ version: '0.23.0', prevTag: 'v0.22.0', body: TAGGED, prs, releasePr: 76, repo: 'dodd-zone/dodd', install: 'Update now on Dodd status' });
const EXPECTED = [
  'Finishes the parallel-agent work.',
  '',
  '### Highlights',
  '- **Model advisor:** suggests a better model, never switches. (#73)',
  '- **Shorter brief:** one line for worktrees. (#72)',
  '',
  '### Changes',
  '**Added**',
  '- Model advisor (#73)',
  '',
  '**Changed**',
  '- Shorter brief (#72)',
  '',
  '**Fixed**',
  '- Proposals account (#72)',
  '',
  '### Upgrade notes',
  '1. Run the migration.',
  '- not an entry',
  '',
  '### Pull requests',
  '#72 · #73 · #76 (release)',
  '',
  '**Full changelog:** [v0.22.0...v0.23.0](https://github.com/dodd-zone/dodd/compare/v0.22.0...v0.23.0) · **Install:** Update now on Dodd status',
  '',
].join('\n');
check('tagged section: the approved format, exactly', page === EXPECTED, page);

const colon = releaseNotes({ version: '1.1.0', body: 'Highlights:\n- **Advisor:** suggests.\n\n- **Added:** Advisor: suggests a model — prose.\n- **Fixed:** Other — prose.', prs: [{ number: 9, lines: ['- **Added:** Advisor: suggests a model — prose.'] }] });
check('a highlight named like the part of a title before its colon gets the PR', colon.includes('- **Advisor:** suggests. (#9)') && colon.includes('- Advisor: suggests a model (#9)'), colon);

const UNTAGGED = [
  '- `dodd_brief`: the worktree sections are replaced by one line. The rest is detail.',
  '- Fixed: the Proposals page ran as the wrong account. Detail.',
].join('\n');
const legacy = releaseNotes({ version: '1.0.1', prevTag: 'v1.0.0', body: UNTAGGED, prs: [{ number: 5, lines: ['- Fixed: the Proposals page ran as the wrong account. Detail.'] }], releasePr: null, repo: 'o/r' });
check('untagged section: Changed and Fixed groups, first sentences, no Highlights', legacy.includes('**Changed**\n- `dodd_brief`: the worktree sections are replaced by one line.\n') &&
  legacy.includes('**Fixed**\n- The Proposals page ran as the wrong account. (#5)') && !legacy.includes('### Highlights') && !legacy.includes('The rest is detail'), legacy);
check('untagged section: a plain summary, "None." upgrade notes, no release PR yet', legacy.startsWith('2 changes: 1 changed, 1 fixed.') && legacy.includes('### Upgrade notes\nNone.') && legacy.includes('### Pull requests\n#5\n'), legacy);
check('no install line when none is given', !legacy.includes('Install'), legacy);

const GROUPED = '### Features\n\n- A new page.\n\n### Fixes\n\n- A fix. More.\n';
const grouped = releaseNotes({ version: '0.2.0', prevTag: null, body: GROUPED });
check('### Features / ### Fixes headings group untagged bullets', grouped.includes('**Added**\n- A new page.') && grouped.includes('**Fixed**\n- A fix.') && !grouped.includes('**Changed**'), grouped);
check('no PRs: "Direct release commits."; no previous tag: the tag alone', grouped.includes('### Pull requests\nDirect release commits.') && grouped.includes('**Full changelog:** v0.2.0'), grouped);
const one = releaseNotes({ version: '0.2.1', body: 'Highlights:\n- **X:** y.\n\n- **Fixed:** One fix — detail.' });
check('a single change: its line is the summary and Highlights are left out', one.startsWith('One fix\n') && !one.includes('### Highlights'), one);
check('fallbackSummary counts groups', fallbackSummary([{ group: 'Added' }, { group: 'Added' }, { group: 'Fixed' }]) === '3 changes: 2 added, 1 fixed.');

{
  const body = 'Summary: s\n\nHighlights:\n- **X:** a highlight.\n\n- **Added:** X — y\n  - a sub-bullet\n- plain line\n- **Fixed:** z\n* **Note:** n\n\n### Upgrade notes\n\n- run this\n';
  const added = body.split('\n').map((l) => l.trim()).filter(Boolean);
  const got = untaggedBullets(added, body).join('|');
  check('untaggedBullets: only entries without a tag, not highlights, sub-bullets or upgrade notes', got === '- plain line|* **Note:** n', got);
}

// ---------- tags and subjects
check('previousTag: the newest semver tag below the version', previousTag(['v0.9.0', 'v0.22.0', 'v0.23.0', 'v0.3.0', 'junk', ''], '0.23.0') === 'v0.22.0');
check('previousTag: none below', previousTag(['v1.0.0'], '1.0.0') === null);
check('prFromSubject: a feature merge', JSON.stringify(prFromSubject('Merge pull request #72 from dodd-zone/fix/brief-attention')) === '{"number":72,"kind":"pr"}');
check('prFromSubject: the release merge from stage', prFromSubject('Merge pull request #76 from dodd-zone/stage').kind === 'release');
check('prFromSubject: a main -> stage sync merge', prFromSubject('Merge pull request #80 from dodd-zone/main').kind === 'sync');
check('prFromSubject: a squash subject', prFromSubject('release.mjs: make the GitHub release (#64)').number === 64);
check('prFromSubject: a plain commit is no PR', prFromSubject('Release 0.23.0') === null);
check('prFromSubject: a merge-train member is its PR', JSON.stringify(prFromSubject('Merge #302 (875423c90df1) into train/3')) === '{"number":302,"kind":"pr"}');
check('prFromSubject: a train landing is no PR (its members are)', prFromSubject('Merge train/3: #302, #298') === null);

// ---------- releasePrs against a temp repo
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'release-notes-selftest-'));
const env = { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.com', GIT_CONFIG_NOSYSTEM: '1' };
const sh = (...a) => execFileSync('git', a, { cwd: tmp, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const git = (...a) => {
  try {
    return sh(...a);
  } catch {
    return null;
  }
};
const log = (extra) => fs.writeFileSync(path.join(tmp, 'CHANGELOG.md'), `# Changelog\n\n## Unreleased\n\n${extra}## 1.0.0 (2026-01-01)\n\n- First.\n`);
try {
  sh('init', '-q', '-b', 'stage');
  log('');
  sh('add', '-A');
  sh('commit', '-q', '-m', 'init');
  sh('tag', 'v1.0.0');
  sh('switch', '-q', '-c', 'feat/a');
  log('- **Added:** Feature A — detail.\n\n');
  sh('commit', '-q', '-am', 'feature a');
  sh('switch', '-q', 'stage');
  sh('merge', '-q', '--no-ff', 'feat/a', '-m', 'Merge pull request #12 from o/feat/a');
  log('- **Added:** Feature A — detail.\n- **Fixed:** Bug B — detail.\n\n');
  sh('commit', '-q', '-am', 'Fix bug B (#13)');
  const r = releasePrs(git, { from: 'v1.0.0', to: 'HEAD' });
  check('releasePrs: merge and squash PRs, oldest first, with the lines each added', r.prs.map((p) => p.number).join() === '12,13' && r.prs[0].lines.join() === '- **Added:** Feature A — detail.' && r.prs[1].lines.join() === '- **Fixed:** Bug B — detail.' && r.releasePr === null, r);
  const notes = releaseNotes({ version: '1.1.0', prevTag: 'v1.0.0', body: '- **Added:** Feature A — detail.\n- **Fixed:** Bug B — detail.', prs: r.prs, releasePr: 14 });
  check('releasePrs + releaseNotes: each entry gets its PR', notes.includes('- Feature A (#12)') && notes.includes('- Bug B (#13)') && notes.includes('#12 · #13 · #14 (release)'), notes);

  // A merge train (ops/scripts/train.mjs) beside a plain PR merge: two PRs merged into
  // train/1, which lands on stage as one "Merge train/1: ..." commit.
  sh('tag', 'v1.1.0');
  // Each branch adds its line at the top of Unreleased, or (`last`) at its end, so the
  // train's two members merge without a conflict.
  const branch = (name, entry, last = false) => {
    sh('switch', '-q', '-c', name, 'stage');
    const cur = fs.readFileSync(path.join(tmp, 'CHANGELOG.md'), 'utf8');
    fs.writeFileSync(path.join(tmp, 'CHANGELOG.md'), last ? cur.replace('\n## 1.0.0', `${entry}\n\n## 1.0.0`) : cur.replace('## Unreleased\n\n', `## Unreleased\n\n${entry}\n`));
    sh('commit', '-q', '-am', name);
    return sh('rev-parse', 'HEAD');
  };
  const pinC = branch('feat/c', '- **Added:** Feature C — via train.');
  sh('switch', '-q', 'stage');
  const pinD = branch('feat/d', '- **Fixed:** Bug D — via train.', true);
  sh('switch', '-q', '-c', 'train/1', 'stage');
  sh('merge', '-q', '--no-ff', pinC, '-m', `Merge #20 (${pinC.slice(0, 12)}) into train/1\n\nFeature C\n\nTrain-PR: 20 ${pinC}`);
  sh('merge', '-q', '--no-ff', pinD, '-m', `Merge #21 (${pinD.slice(0, 12)}) into train/1\n\nBug D\n\nTrain-PR: 21 ${pinD}`);
  sh('switch', '-q', 'stage');
  sh('merge', '-q', '--no-ff', 'train/1', '-m', `Merge train/1: #20, #21\n\nLanded-PR: 20 ${pinC}\nLanded-PR: 21 ${pinD}`);
  const pinE = branch('feat/e', '- **Changed:** Change E — plain merge.');
  sh('switch', '-q', 'stage');
  sh('merge', '-q', '--no-ff', pinE, '-m', 'Merge pull request #22 from o/feat/e');
  const t = releasePrs(git, { from: 'v1.1.0', to: 'HEAD' });
  const lines = Object.fromEntries(t.prs.map((p) => [p.number, p.lines.join('|')]));
  check('releasePrs: train members and a plain merge are all PRs, each with only its own lines',
    t.prs.map((p) => p.number).join() === '20,21,22' && lines[20] === '- **Added:** Feature C — via train.' && lines[21] === '- **Fixed:** Bug D — via train.' && lines[22] === '- **Changed:** Change E — plain merge.', t);
  const trainNotes = releaseNotes({ version: '1.2.0', prevTag: 'v1.1.0', body: '- **Added:** Feature C — via train.\n- **Changed:** Change E — plain merge.\n- **Fixed:** Bug D — via train.', prs: t.prs, releasePr: 23 });
  check('releaseNotes: a train release lists its PRs, not "Direct release commits"',
    trainNotes.includes('#20 · #21 · #22 · #23 (release)') && !trainNotes.includes('Direct release commits') && trainNotes.includes('- Feature C (#20)') && trainNotes.includes('- Bug D (#21)'), trainNotes);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

{
  // changelog/<version>.md: its upgrade steps replace the CHANGELOG pointer on the page.
  const body = '- **Added:** A — b.\n\n### Upgrade notes\n\nSee [`changelog/1.1.0.md`](u) for the steps (Before, Automatic, After, Optional, Verify).';
  const steps = '- **Before:** nothing.\n- **After:** restart.';
  const url = 'https://github.com/o/r/blob/v1.1.0/changelog/1.1.0.md';
  const page = releaseNotes({ version: '1.1.0', body, steps, stepsUrl: url });
  check('release page: the file\'s steps and a link to the file at the tag, not the pointer', page.includes(`### Upgrade notes\n${steps}\n\nDetails: [\`changelog/1.1.0.md\`](${url})`) && !page.includes('See [`changelog'), page);
  check('release page: "None." steps show None. with no link', /### Upgrade notes\nNone\.\n\n### Pull requests/.test(releaseNotes({ version: '1.1.0', body, steps: 'None.', stepsUrl: url })));
  check('release page: no file (steps null) keeps the CHANGELOG block', releaseNotes({ version: '1.1.0', body }).includes('### Upgrade notes\nSee [`changelog/1.1.0.md`](u)'));
  check('release page: the pointer block is not an entry', !/- See /.test(page) && parseSection(body).entries.length === 1);
}

console.log(`${passed}/${passed + failed} release-notes checks passed`);
process.exit(failed ? 1 : 0);
