#!/usr/bin/env node
// P-004 read-only run: the tier every merged pull request into stage would get from the classifier before
// (fixtures/review-tier-legacy.mjs) and after (review-tier.mjs, place tiers from .github/path-map.json) the place
// tiers moved into the map, against the tier recorded on the PR (the evidence pack's "tier" in the body, and the
// `dodd/council` PASS status of its head). Only `gh` GETs; nothing is posted. Prints a Markdown report.
//
//   node ops/scripts/fixtures/path-map-p004-run.mjs [--limit 100] [--repo Dodd-Zone/dodd] > report.md
import { spawnSync } from 'node:child_process';
import * as OLD from './review-tier-legacy.mjs';
import * as NEW from '../review-tier.mjs';
import { isSelfProtected } from '../lib/path-map.mjs';

const arg = (name, dflt) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : dflt; };
const REPO = arg('--repo', 'Dodd-Zone/dodd');
const LIMIT = arg('--limit', '100');
const gh = (args) => {
  const r = spawnSync('gh', args, { encoding: 'utf8', maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error(String(r.stderr).split('\n')[0]);
  return JSON.parse(r.stdout);
};
const SEV = { T3: 0, T2: 1, T1: 2 };
const prs = gh(['pr', 'list', '--repo', REPO, '--base', 'stage', '--state', 'merged', '--limit', LIMIT, '--json', 'number,headRefOid,body']).sort((a, b) => a.number - b.number);
const rows = prs.map((pr) => {
  const row = { pr: pr.number, evidence: /"tier":\s*"(T[123])"/.exec(pr.body || '')?.[1] ?? null, council: null, drivers: [], codeInT3: [] };
  const pass = gh(['api', `repos/${REPO}/commits/${pr.headRefOid}/statuses`]).find((s) => s.context === 'dodd/council' && s.state === 'success');
  row.council = /PASS\s+(T[123])/.exec(pass?.description || '')?.[1] ?? null;
  try {
    const { entries } = NEW.entriesFromPr({ pr: pr.number, repo: REPO });
    const before = OLD.classifyDiff(entries, { floor: 'T3' });
    const after = NEW.classifyDiff(entries, { floor: 'T3' });
    Object.assign(row, { files: entries.length, before: before.tier, after: after.tier, changedFiles: after.files.filter((f, i) => f.tier !== before.files[i].tier).map((f) => f.path) });
    row.codeInT3 = after.files.filter((f) => f.tier === 'T3' && !['docs', 'changelog', 'test', 'css'].includes(f.class)).map((f) => f.path);
    const recorded = row.council ?? row.evidence;
    if (recorded && SEV[after.tier] < SEV[recorded]) row.drivers = after.files.filter((f) => isSelfProtected(f.path) || f.path === '.github/path-map.json').map((f) => f.path);
  } catch (e) {
    row.error = String(e.message).slice(0, 100);
  }
  return row;
});
const ok = rows.filter((r) => !r.error);
const rec = (r) => r.council ?? r.evidence;
const withRec = ok.filter(rec);
const lower = withRec.filter((r) => SEV[r.after] < SEV[rec(r)]);
const higher = withRec.filter((r) => SEV[r.after] > SEV[rec(r)]);
const out = [];
out.push(`# P-004 read-only run: ${REPO}, merged pull requests into stage`, '');
out.push(`${rows.length} merged PRs (limit ${LIMIT}), ${ok.length} classified, ${rows.length - ok.length} unreadable. Tier per PR: before = the classifier before C3 (fixtures/review-tier-legacy.mjs), after = review-tier.mjs reading the place tiers from the map.`);
out.push('Recorded tier = the `dodd/council` PASS status of the merged head, else the evidence pack tier in the body; absent on the early PRs.', '');
out.push(`- before vs after: ${ok.filter((r) => r.before === r.after).length} same, ${ok.filter((r) => r.before !== r.after).length} different; files whose tier changed: ${ok.reduce((n, r) => n + r.changedFiles.length, 0)}`);
out.push(`- of those files, not self-protected (the one deliberate difference: SELF_PROTECTED paths are T1 in code): ${ok.reduce((n, r) => n + r.changedFiles.filter((p) => !isSelfProtected(p)).length, 0)}`);
out.push(`- classifier (after) vs recorded tier, on ${withRec.length} PRs with a record: ${withRec.length - lower.length - higher.length} agree, ${lower.length} lighter than recorded, ${higher.length} heavier than recorded`);
out.push(`- classifier T3 where the record is higher (the unsafe direction for an automatic T3 pass): ${withRec.filter((r) => r.after === 'T3' && rec(r) !== 'T3').length}; lighter than recorded but not T3: ${lower.filter((r) => r.after !== 'T3').length}`);
out.push(`- code files in T3: ${ok.reduce((n, r) => n + r.codeInT3.length, 0)} (T3 PRs: ${ok.filter((r) => r.after === 'T3').length})`, '');
out.push('| PR | files | before | after | evidence | council | note |', '|---|---|---|---|---|---|---|');
for (const r of rows) {
  const note = r.error ? `unreadable: ${r.error}` : r.drivers.length ? `lighter than recorded; self-protected or map paths: ${r.drivers.join(', ')}` : rec(r) && SEV[r.after] < SEV[rec(r)] ? 'lighter than recorded' : rec(r) && SEV[r.after] > SEV[rec(r)] ? 'heavier than recorded' : '';
  out.push(`| #${r.pr} | ${r.files ?? ''} | ${r.before ?? ''} | ${r.after ?? ''} | ${r.evidence ?? ''} | ${r.council ?? ''} | ${note} |`);
}
process.stdout.write(`${out.join('\n')}\n`);
if (ok.some((r) => r.codeInT3.length) || rows.some((r) => r.error)) process.exitCode = 1; // a code file in T3, or a PR that could not be read, blocks
