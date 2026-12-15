#!/usr/bin/env node
// Self-test for the changelog and version helpers release.mjs and upgrade.mjs use
// (ops/scripts/lib/changelog.mjs). Pure functions: no files, no git.
//
//   node ops/scripts/changelog.selftest.mjs
import { collectUpgradeNotes, cutRelease, freshUnreleased, localDate, pointerBlock, sections, sectionsBetween, shippedChanges, stampRelease, stepsProblem, stepsShapeWarnings, stepsUnfilled, unreleasedAdded, upgradeNotes, upgradeSteps, withPointer } from './lib/changelog.mjs';

let passed = 0;
let failed = 0;
const check = (name, cond, detail = '') => {
  if (cond) passed++;
  else {
    failed++;
    console.log(`FAIL ${name}${detail ? `\n     ${JSON.stringify(detail)}` : ''}`);
  }
};

const LOG = '# Changelog\n\nIntro.\n\n## Unreleased\n\n### Features\n\n- A thing.\n\n### Upgrade notes\n\n1. Do this.\n\n### Fixes\n\n- A fix.\n\n## 0.1.0 (2026-01-01)\n\n- First.\n';

const cut = cutRelease(LOG, '0.2.0', '2026-02-03');
check('cutRelease opens an empty Unreleased and dates the version', cut.includes('## Unreleased\n\n## 0.2.0 (2026-02-03)\n'), cut);
check('cutRelease keeps the blank line after the version heading', cut.includes('## 0.2.0 (2026-02-03)\n\n### Features'), cut);
check('cutRelease leaves the rest unchanged', cut.endsWith('### Fixes\n\n- A fix.\n\n## 0.1.0 (2026-01-01)\n\n- First.\n'), cut);
const named = cutRelease(LOG.replace('## Unreleased', '## Unreleased (0.2.0)'), '0.2.0', '2026-02-03');
check('cutRelease accepts "Unreleased (<version>)"', named.includes('## Unreleased\n\n## 0.2.0 (2026-02-03)\n\n### Features'), named);
check('cutRelease keeps CRLF files intact', cutRelease(LOG.replace(/\n/g, '\r\n'), '0.2.0', '2026-02-03').includes('## 0.2.0 (2026-02-03)\r\n\r\n### Features'));
let threw = false;
try {
  cutRelease('# Changelog\n', '0.2.0', '2026-02-03');
} catch {
  threw = true;
}
check('cutRelease refuses a changelog without Unreleased', threw);

const s = sections(cut);
check('sections reads the cut changelog', s[0].unreleased && !s[0].body && s[1].version === '0.2.0' && s[1].date === '2026-02-03', s.map((x) => x.heading));
check('upgrade notes stop at the next ### heading', upgradeNotes(s[1].body) === '1. Do this.', upgradeNotes(s[1].body));
check('sectionsBetween picks the versions after from, up to to', sectionsBetween(cut, '0.1.0', '0.2.0').map((x) => x.version).join() === '0.2.0');

check('shippedChanges: code and core instructions ship', shippedChanges(['apps/x.ts', 'ops/scripts/a.mjs', 'CLAUDE.core.md', 'migrations/0001-a.mjs']).length === 4);
check('shippedChanges: docs, CI and the changelog do not', shippedChanges(['docs/setup.md', '.github/workflows/ci.yml', 'CHANGELOG.md', 'README.md']).length === 0);
const before = '## Unreleased\n\n### Fixes\n\n- Old line.\n\n## 0.1.0 (2026-01-01)\n\n- First.\n';
check('unreleasedAdded: a new bullet counts', unreleasedAdded(before, before.replace('- Old line.', '- Old line.\n- New line.')).join() === '- New line.');
check('unreleasedAdded: a new heading alone does not', unreleasedAdded(before, before.replace('### Fixes', '### Features\n\n### Fixes')).length === 0);
check('unreleasedAdded: lines under a released version do not', unreleasedAdded(before, before.replace('- First.', '- First.\n- Later.')).length === 0);
check('unreleasedAdded: no base changelog means every line is new', unreleasedAdded('', before).join() === '- Old line.');

check('localDate uses the local calendar day', localDate(new Date(2026, 9, 26, 0, 30)) === '2026-10-26' && localDate(new Date(2026, 0, 5, 23, 59)) === '2026-01-05');

// ---------- changelog/<version>.md release files
const FULL = '- **Before:** close the dashboard.\n- **Automatic:** migration 0009.\n- **After:** restart.\n- **Optional:** nothing.\n- **Verify:** doctor.';
const FILE = `# Dodd core, unreleased\n\nA summary.\n\n## What changed\n\n- A thing.\n\n## Upgrade steps\n\n${FULL}\n`;
check('upgradeSteps reads the section up to the end', upgradeSteps(FILE) === FULL, upgradeSteps(FILE));
check('upgradeSteps stops at the next ## heading, keeps ### inside, reads CRLF', upgradeSteps(`${FILE}\n## Notes\n\nx\n`) === FULL && upgradeSteps('## Upgrade steps\r\n\r\n- **Before:** a\r\n### Sub\r\n- b\r\n') === '- **Before:** a\r\n### Sub\r\n- b');
check('upgradeSteps: no section is null, an empty one is ""', upgradeSteps('# x\n\n## What changed\n') === null && upgradeSteps('## Upgrade steps\n') === '');
check('stepsUnfilled: blank, comments only, the template\'s "..." bullets', stepsUnfilled('') && stepsUnfilled('<!-- write them -->') && stepsUnfilled('- **Before:** ...\n- **After:**\n- …'));
check('stepsUnfilled: "None." and real text are filled', !stepsUnfilled('None.') && !stepsUnfilled('- **Before:** nothing.') && !stepsUnfilled('<!-- c -->\nNone.'));
check('stepsProblem: missing file, no section, empty section each say how to fix it',
  /is missing: copy changelog\/_template\.md/.test(stepsProblem(null)) && /has no "## Upgrade steps" section/.test(stepsProblem('# x\n')) &&
  /are empty: write the five labels/.test(stepsProblem('## Upgrade steps\n\n- **Before:** ...\n')) && /`None\.`/.test(stepsProblem(null)));
check('stepsProblem: None. and a full block pass', stepsProblem('## Upgrade steps\n\nNone.\n') === null && stepsProblem(FILE) === null);
check('stepsShapeWarnings: the five labels in order, or None., warn nothing', stepsShapeWarnings(FULL).length === 0 && stepsShapeWarnings('None.').length === 0);
const warn = stepsShapeWarnings('- **After:** a\n- **Before:** b');
check('stepsShapeWarnings: missing labels and the wrong order are named', warn.length === 2 && /Automatic/.test(warn[0]) && /out of order/.test(warn[1]), warn);
check('stampRelease dates the heading', stampRelease(FILE, { name: 'Dodd core', version: '0.26.0', date: '2026-11-10' }).startsWith('# Dodd core 0.26.0 (2026-11-10)\n\nA summary.'));
const fresh = freshUnreleased(`# <name> <version> (<date>)\n\n<One-paragraph summary.>\n\n## What changed\n\n<details>\n\n## Upgrade steps\n\n- **Before:** ...\n`, 'Dodd core');
check('freshUnreleased: the template with an unreleased heading and empty steps (so the next --prepare refuses until they are written)',
  fresh.startsWith('# Dodd core, unreleased\n\n<One-paragraph summary.>') && /## What changed\n\n## Upgrade steps\n\n<!--/.test(fresh) && /is empty|are empty/.test(stepsProblem(fresh) ?? ''), fresh);
check('freshUnreleased: without a template it still has both sections; a CRLF template stays CRLF', /## What changed/.test(freshUnreleased(null, 'X')) && upgradeSteps(freshUnreleased(null, 'X')) !== null && freshUnreleased('# a\r\n\r\n## What changed\r\n\r\n## Upgrade steps\r\n', 'X').includes('\r\n## Upgrade steps\r\n'));
check('pointerBlock: a link to the file, or None.', pointerBlock('0.26.0', FULL, 'https://x/blob/v0.26.0/changelog/0.26.0.md') === '### Upgrade notes\n\nSee [`changelog/0.26.0.md`](https://x/blob/v0.26.0/changelog/0.26.0.md) for the steps (Before, Automatic, After, Optional, Verify).' && pointerBlock('0.26.0', 'None.', 'u') === '### Upgrade notes\n\nNone.');
const LOG2 = '# Changelog\n\n## Unreleased\n\n## 0.26.0 (2026-11-10)\n\nSummary: s.\n\n- **Added:** a — b.\n\n### Changes\n\n- c.\n\n## 0.25.0 (2026-11-09)\n\n- old.\n';
const pointed = withPointer(LOG2, '0.26.0', pointerBlock('0.26.0', 'None.'));
check('withPointer: the block is the section\'s last part, after any ### heading, before the next version', pointed.includes('- c.\n\n### Upgrade notes\n\nNone.\n\n## 0.25.0') && upgradeNotes(sections(pointed)[1].body) === 'None.', pointed);
check('withPointer: a section that has a block is left alone', withPointer(pointed, '0.26.0', '### Upgrade notes\n\nother') === pointed);
check('withPointer: the last section of a file keeps its final newline; CRLF stays CRLF', withPointer('## 0.1.0 (d)\n\n- x\n', '0.1.0', 'B') === '## 0.1.0 (d)\n\n- x\n\nB\n' && withPointer(LOG2.replace(/\n/g, '\r\n'), '0.25.0', 'B').endsWith('- old.\r\n\r\nB\r\n'));
const between = sectionsBetween(`## 0.3.0 (c)\n\n- c\n\n### Upgrade notes\n\nSee the file.\n\n## 0.2.0 (b)\n\n- b\n\n### Upgrade notes\n\n- Do b.\n\n## 0.1.5 (a)\n\n### Upgrade notes\n\nNone.\n\n## 0.1.0 (z)\n`, '0.1.0', '0.3.0');
const files = { '0.3.0': `# x\n\n## Upgrade steps\n\n${FULL}\n` };
const collected = collectUpgradeNotes(between, { label: (v) => `core ${v}`, readFile: (v) => files[v] ?? null });
check('collectUpgradeNotes: the file\'s steps first, else the CHANGELOG block; None. is left out; labelled',
  collected.length === 2 && collected[0].label === 'core 0.3.0' && collected[0].notes === FULL && collected[0].source === 'changelog/0.3.0.md' &&
  collected[1].notes === '- Do b.' && collected[1].source === 'CHANGELOG.md', collected);
check('collectUpgradeNotes: a file with unfilled steps falls back to the block', collectUpgradeNotes(between.slice(0, 1), { readFile: () => '## Upgrade steps\n\n<!-- -->\n' })[0].notes === 'See the file.');

console.log(`${passed}/${passed + failed} changelog checks passed`);
process.exit(failed ? 1 : 0);
