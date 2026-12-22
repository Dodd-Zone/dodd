#!/usr/bin/env node
// Self-test for changelog fragments: the format (lib/changelog-fragments.mjs) and
// the PR gate (changelog-check.mjs, run in a temporary git repo that holds a copy
// of the scripts). The release assembly is in changelog-release.selftest.mjs. No network.
//
//   node ops/scripts/changelog-fragments.selftest.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isFragmentPath, mergeSteps, parseFragment } from './lib/changelog-fragments.mjs';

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
const F = 'changelog/unreleased/2026-12-09-f.md';

// ---------- which files are fragments
check('isFragmentPath: a .md directly in changelog/unreleased/', isFragmentPath('changelog/unreleased/2026-12-09-a.md') && isFragmentPath('changelog\\unreleased\\2026-12-09-a.md'));
check('isFragmentPath: not the README, the template, other folders or other types',
  !isFragmentPath('changelog/unreleased/README.md') && !isFragmentPath('changelog/unreleased/_template.md') && !isFragmentPath('changelog/unreleased.md') && !isFragmentPath('changelog/unreleased/sub/a.md') && !isFragmentPath('changelog/unreleased/a.txt') && !isFragmentPath('changelog/1.0.0.md'));

// ---------- parseFragment
const ok = parseFragment(frag('Fixed', '"Smoke timeout — gone."', '\n## What changed\nDetails.\n\n## Upgrade steps\n- **After:** restart.\n- **Verify:** doctor.\n'), F);
check('parseFragment: type, summary (quoted), details and steps', !ok.problems.length && ok.type === 'Fixed' && ok.summary === 'Smoke timeout — gone.' && ok.what === 'Details.' && ok.steps.map((s) => s.label).join() === 'After,Verify', ok);
const bad = (text, file = F) => parseFragment(text, file).problems.join(' | ');
check('parseFragment: a comment after the type is dropped; single quotes work; CRLF and a BOM are read',
  parseFragment(frag('Added # a type', '"x"'), F).type === 'Added' && parseFragment(frag('Added', "'It''s one'"), F).summary === "It's one" && !bad(`﻿${frag('Added', '"x"').replace(/\n/g, '\r\n')}`));
const hashed = 'Fix the thing (see #123) — details';
check('parseFragment: an unquoted summary with " #" is refused (it would be cut there), not truncated; quoted it keeps its text',
  /double quotes/.test(bad(frag('Fixed', hashed))) && parseFragment(frag('Fixed', hashed), F).summary === '' && parseFragment(frag('Fixed', `"${hashed}"`), F).summary === hashed && /double quotes/.test(bad(frag('Fixed', '#123 fix'))), bad(frag('Fixed', hashed)));
check('parseFragment: a comment after a quoted summary is dropped', parseFragment(frag('Fixed', '"Quoted (#9)" # note'), F).summary === 'Quoted (#9)');
check('parseFragment: no frontmatter is named', /f\.md: no frontmatter/.test(bad('just text')), bad('just text'));
check('parseFragment: an unknown type lists the five', /type "Bogus" must be one of Added, Changed, Fixed, Security, Removed/.test(bad(frag('Bogus', 'x'))), bad(frag('Bogus', 'x')));
check('parseFragment: a missing type and a lower-case type are refused', /type is missing/.test(bad('---\nsummary: x\n---\n')) && /type "fixed"/.test(bad(frag('fixed', 'x'))));
check('parseFragment: an empty, missing, multi-line or placeholder summary is refused',
  /summary is missing or empty/.test(bad(frag('Fixed', '""'))) && /summary is missing or empty/.test(bad('---\ntype: Fixed\n---\n')) && /one line/.test(bad(frag('Fixed', '>'))) &&
  /placeholder/.test(bad(frag('Fixed', '"<one line of what changed>"'))) && /placeholder/.test(bad(frag('Fixed', 'TODO'))));
check('parseFragment: the file name must be <YYYY-MM-DD>-<slug>.md',
  /file name must be <YYYY-MM-DD>-<slug>\.md/.test(bad(frag('Fixed', 'x'), 'changelog/unreleased/fix.md')) && /file name must be/.test(bad(frag('Fixed', 'x'), 'changelog/unreleased/2026-13-09-a.md')) &&
  /file name must be/.test(bad(frag('Fixed', 'x'), 'changelog/unreleased/2026-12-09-A_b.md')) && !bad(frag('Fixed', 'x'), 'changelog/unreleased/2026-12-09-a-b-2.md'));
check('parseFragment: steps need labelled bullets with the five labels; None. and the template\'s "..." are no steps',
  /outside the labelled bullets/.test(bad(frag('Fixed', 'x', '\n## Upgrade steps\nRestart it.\n'))) && /label "Later"/.test(bad(frag('Fixed', 'x', '\n## Upgrade steps\n- **Later:** a\n'))) &&
  !parseFragment(frag('Fixed', 'x', '\n## Upgrade steps\nNone.\n'), F).steps.length && !parseFragment(frag('Fixed', 'x', '\n## Upgrade steps\n- **Before:** ...\n<!-- c -->\n'), F).steps.length);
// Headings: the two known ones in any letter case; every other level 1-2 heading, and a ### lookalike, is a problem (its text would be lost).
const caseless = parseFragment(frag('Fixed', 'x', '\n## WHAT Changed\nD.\n\n## upgrade STEPS\n- **After:** restart.\n'), F);
check('parseFragment: "## What Changed" and "## upgrade STEPS" are read in any letter case', !caseless.problems.length && caseless.what === 'D.' && caseless.steps.length === 1, caseless);
for (const h of ['## Upgrade steps:', '### Upgrade steps', '## Upgrade notes', '##Upgrade steps', '## Upgrade  steps', '# What changed', '## Notes']) {
  check(`parseFragment: the heading "${h}" is a problem, not silently dropped`, /is not read/.test(bad(frag('Fixed', 'x', `\n${h}\n- **After:** restart.\n`))), bad(frag('Fixed', 'x', `\n${h}\n- **After:** restart.\n`)));
}
const fenced = parseFragment(frag('Fixed', 'x', '\n## What changed\nBefore.\n```md\n## Upgrade steps\n# not a heading\n```\nAfter.\n\n## Upgrade steps\n- **After:** go.\n'), F);
check('parseFragment: a "## " line inside a code fence is text, not a heading', !fenced.problems.length && fenced.what.includes('## Upgrade steps\n# not a heading') && fenced.what.endsWith('After.') && fenced.steps.length === 1, fenced);
check('parseFragment: text before the first heading and a repeated heading are problems',
  /text before the first/.test(bad(frag('Fixed', 'x', '\nSome text.\n## What changed\nD.\n'))) && /appears twice/.test(bad(frag('Fixed', 'x', '\n## What changed\nA.\n## What changed\nB.\n'))) && !bad(frag('Fixed', 'x', '\n<!-- c -->\n\n## What changed\nD.\n')));

{
  const step = (label, text) => ({ label, text });
  const merged = mergeSteps([[step('Verify', 'doctor.'), step('After', 'restart.')], [step('Verify', ' doctor. '), step('After', 'restart.\n  Then wait.')], [step('Optional', 'doctor.')]]);
  check('mergeSteps: a repeated step is written once; another label or another text is another step',
    merged === '- **After:** restart.\n- **After:** restart.\n  Then wait.\n- **Optional:** doctor.\n- **Verify:** doctor.', merged);
}

const CHANGELOG = '# Changelog\n\nIntro.\n\n## Unreleased\n\n- **Added:** Old style — a line an earlier PR put here.\n\n## 0.1.0 (2026-01-01)\n\n- First.\n';

// ---------- the gate, in a temporary repo
const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-fragments-'));
const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', DODD_NO_BROWSER: '1' };
const git = (...a) => execFileSync('git', a, { cwd: tmp, encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'] });
const put = (rel, text) => {
  fs.mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true });
  fs.writeFileSync(path.join(tmp, rel), text);
};
const OLD = 'changelog/unreleased/2026-12-01-old.md';
try {
  git('init', '-q', '-b', 'stage');
  for (const f of ['changelog-check.mjs', 'lib/changelog.mjs', 'lib/changelog-fragments.mjs', 'lib/release-notes.mjs']) put(`ops/scripts/${f}`, fs.readFileSync(path.join(here, f), 'utf8'));
  put('CHANGELOG.md', CHANGELOG);
  put('changelog/unreleased/README.md', '# Fragments\n');
  put(OLD, frag('Added', '"An older change."'));
  put('apps/a.ts', '1\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'init');
  // A value is the new text of a file; null deletes it.
  const gate = (steps, skip = '') => {
    git('switch', '-q', '-C', 'pr', 'stage');
    for (const [rel, text] of Object.entries(steps)) {
      if (text === null) fs.rmSync(path.join(tmp, rel));
      else put(rel, text);
    }
    git('add', '-A');
    git('commit', '-q', '-m', 'change');
    return spawnSync(process.execPath, ['ops/scripts/changelog-check.mjs', '--base', 'stage'], { cwd: tmp, encoding: 'utf8', env: { ...env, SKIP: skip } });
  };
  const out = (r) => `${r.stdout}${r.stderr}`;
  const code = { 'apps/a.ts': '2\n' };
  const NEW = 'changelog/unreleased/2026-12-09-x.md';
  let r = gate({ ...code, [NEW]: frag('Fixed', '"A fix."') });
  check('gate: a shipped change with a valid fragment passes', r.status === 0 && /valid changelog fragment/.test(out(r)) && !/warning/.test(out(r)), out(r));
  r = gate(code);
  check('gate: a shipped change with no fragment and no CHANGELOG line fails and names the fragment path', r.status === 1 && /adds no changelog fragment/.test(out(r)) && /changelog\/unreleased\/<YYYY-MM-DD>-<slug>\.md/.test(out(r)), out(r));
  r = gate({ ...code, 'changelog/unreleased/README.md': '# Fragments, edited\n' });
  check('gate: editing the README is not a fragment', r.status === 1, out(r));
  r = gate({ ...code, [NEW]: frag('Bogus', '"x"') });
  check('gate: an invalid fragment (unknown type) fails and says which', r.status === 1 && /2026-12-09-x\.md: type "Bogus" must be one of/.test(out(r)), out(r));
  r = gate({ ...code, [NEW]: frag('Fixed', '""') });
  check('gate: a fragment with an empty summary fails', r.status === 1 && /summary is missing or empty/.test(out(r)), out(r));
  r = gate({ ...code, [NEW]: frag('Fixed', 'Fix it (see #12) now') });
  check('gate: an unquoted summary with " #" fails and says to quote it', r.status === 1 && /double quotes/.test(out(r)), out(r));
  r = gate({ ...code, 'changelog/unreleased/fix.md': frag('Fixed', '"A fix."') });
  check('gate: a fragment named without the date fails', r.status === 1 && /file name must be <YYYY-MM-DD>-<slug>\.md/.test(out(r)), out(r));
  r = gate({ ...code, [NEW]: frag('Fixed', '"A fix."', '\n## Upgrade Steps:\n- **After:** go.\n') });
  check('gate: a heading the release would not read fails', r.status === 1 && /is not read/.test(out(r)), out(r));
  r = gate({ 'docs/a.md': 'x\n', [NEW]: frag('Fixed', '""') });
  check('gate: a bad fragment fails even when nothing that ships changed', r.status === 1, out(r));
  r = gate({ ...code, [OLD]: frag('Added', '"An older change, reworded."') });
  check('gate: editing an old fragment (valid) is not this PR\'s own entry', r.status === 1 && /adds no changelog fragment/.test(out(r)), out(r));
  r = gate({ 'docs/a.md': 'x\n', [OLD]: frag('Bogus', '"An older change."') });
  check('gate: an edit that makes an old fragment invalid fails, shipped change or not', r.status === 1 && /2026-12-01-old\.md: type "Bogus"/.test(out(r)), out(r));
  r = gate({ ...code, [OLD]: null });
  check('gate: deleting a fragment is not an entry', r.status === 1 && /adds no changelog fragment/.test(out(r)), out(r));
  r = gate({ ...code, [OLD]: null, 'changelog/unreleased/2026-12-02-renamed.md': frag('Added', '"An older change."') });
  check('gate: a pure rename of an old fragment is not an entry', r.status === 1 && /adds no changelog fragment/.test(out(r)), out(r));
  r = gate({ ...code, [OLD]: null, 'changelog/unreleased/2026-12-02-renamed.md': frag('Added', '"An older change."'), [NEW]: frag('Fixed', '"A fix."') });
  check('gate: a new fragment beside a rename still counts', r.status === 0, out(r));
  r = gate({ ...code, [OLD]: null, 'changelog/unreleased/Bad Name.md': frag('Added', '"An older change."') });
  check('gate: a rename to an invalid name fails', r.status === 1 && /file name must be/.test(out(r)), out(r));
  r = gate({ ...code, [NEW]: frag('Fixed', '"A fix."'), 'CHANGELOG.md': CHANGELOG.replace('## Unreleased\n', '## Unreleased\n\n- **Fixed:** A fix — twice.\n') });
  check('gate: a fragment and a CHANGELOG line pass with a warning that the change would be listed twice', r.status === 0 && /warning: this change also adds 1 line\(s\) under "## Unreleased".*listed twice/.test(out(r)), out(r));
  r = gate({ ...code, 'CHANGELOG.md': CHANGELOG.replace('## Unreleased\n', '## Unreleased\n\n- **Fixed:** Old way — a PR opened before.\n') });
  check('gate (transition): a CHANGELOG line and no fragment passes with a warning to use a fragment', r.status === 0 && /warning: CHANGELOG\.md and changelog\/unreleased\.md are no longer edited by a PR: add a fragment/.test(out(r)), out(r));
  r = gate(code, 'true');
  check('gate: the skip-changelog label passes a shipped change with no entry', r.status === 0 && /skipped by the skip-changelog label/.test(out(r)), out(r));
  r = gate({ 'docs/a.md': 'x\n' });
  check('gate: a docs-only change needs nothing', r.status === 0 && /none that ships/.test(out(r)), out(r));
  git('switch', '-q', 'stage');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(`${passed}/${passed + failed} changelog-fragment checks passed`);
process.exit(failed ? 1 : 0);
