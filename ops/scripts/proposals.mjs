#!/usr/bin/env node
// The proposal queue from the command line: improvement ideas that sessions wrote,
// waiting for a decision. The dashboard's Review page (/review) does
// the same, and also turns one into a task. docs/shipping.md, "Ideas from sessions".
//
//   node ops/scripts/proposals.mjs [--ws <workspace>] intake [--backfill]   # read logs (and, once, old summaries)
//   node ops/scripts/proposals.mjs list [--held|--all]                     # pending items, those over the weekly limit, or every one
//   node ops/scripts/proposals.mjs admit <cid>                             # offer a held back one now, over the weekly limit
//   node ops/scripts/proposals.mjs show <cid>                              # one item and its issue text
//   node ops/scripts/proposals.mjs issue <cid> [--yes] [--force] [--again]  # open it as a core proposal issue
//   node ops/scripts/proposals.mjs lesson <cid>                            # send it to the lesson queue
//   node ops/scripts/proposals.mjs merge <cid> <into-cid>
//   node ops/scripts/proposals.mjs reject <cid> [--note <text>]
//   node ops/scripts/proposals.mjs done <cid> [--ref <pr|commit|release>] [--note <text>]   # already built
//   node ops/scripts/proposals.mjs suggest <cid> --action <a> [--target <cid>] --note <why> [--by <who>]
//   node ops/scripts/proposals.mjs suggest <cid> --clear
//   node ops/scripts/proposals.mjs suggest --file <suggestions.json> [--by <who>]   # [{ cid, action, target?, note }]
//
// A suggestion is advice shown next to an item on Review (actions: done,
// merge, issue, task, lesson, reject, keep); it decides nothing.
//
// `issue` scans the text with the leak scan's rules first. On a work install
// (dodd.config.yaml instance.kind: work) any finding refuses; elsewhere it needs
// --force. It shows the text and asks before posting, unless --yes. The repo is
// modules.dodd-improve.config.proposalsRepo, else the core's origin remote. It posts
// as modules.dodd-improve.config.ghUser, else the
// DODD_GH_ACCOUNTS account, and refuses when gh has no token for it. When an earlier
// attempt has no recorded result it posts nothing and says so; look on GitHub, and
// post again with --again.
// A cid may be shortened to any unique part of it.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { execFileSync } from '../../packages/core-lib/src/child-process.mjs';
import { fileURLToPath } from 'node:url';
import { configFileOf } from './lib/legacy-names.mjs';
import { yamlLib } from './lib/migrations.mjs';
import { loadRules, scanText } from './lib/leak-rules.mjs';
import { runGh } from './lib/gh.mjs';
import { ghEnvStrict, proposalsGhUser } from '../../packages/core-lib/src/gh-accounts.mjs';

const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const L = await import(new URL('../../packages/lessons/src/index.mjs', import.meta.url).href);
const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const opt = (n) => {
  const i = argv.indexOf(n);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : undefined;
};
const fail = (msg) => {
  console.error(`proposals: ${msg}`);
  process.exit(2);
};
const positional = argv.filter((a, i) => !a.startsWith('--') && !['--ws', '--note', '--ref', '--action', '--target', '--by', '--file'].includes(argv[i - 1]));
const [cmd = 'list', ...rest] = positional;

const wsArg = opt('--ws') || process.env.DODD_HOME;
if (!wsArg) fail('pass --ws <workspace> (or set DODD_HOME)');
const WS = path.resolve(wsArg);
if (!fs.existsSync(path.join(WS, 'content'))) fail(`${WS} has no content/ folder; is it a workspace?`);

function config() {
  try {
    return yamlLib(CORE).parse(fs.readFileSync(configFileOf(WS), 'utf8')) || {};
  } catch {
    return {};
  }
}
function coreRepo(cfg) {
  const set = cfg.modules?.['dodd-improve']?.config?.proposalsRepo;
  if (typeof set === 'string' && /^[\w.-]+\/[\w.-]+$/.test(set)) return set;
  try {
    return L.repoFromRemote(execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: CORE, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
  } catch {
    return null;
  }
}
function resolveCid(part) {
  if (!part) fail('which proposal? pass its cid (or a unique part of it)');
  const items = L.readProposals(WS).items;
  const exact = items.find((i) => i.cid === part);
  if (exact) return exact.cid;
  const hits = items.filter((i) => i.cid.includes(part));
  if (hits.length === 1) return hits[0].cid;
  fail(hits.length ? `"${part}" matches ${hits.length} proposals; be more specific` : `no proposal matches "${part}"`);
}
const asked = (i) => {
  const c = i.status === 'pending' ? L.changesAskedOf('proposal', i) : null;
  return c ? `\n         the user asks for changes (${c.at.slice(0, 10)}): ${c.note.replace(/\s+/g, ' ')}` : '';
};
const line = (i) =>
  `${i.status.padEnd(8)} ${i.draft.layer.padEnd(9)} ${i.draft.title}${i.mentions?.length ? `  (+${i.mentions.length} mention${i.mentions.length === 1 ? '' : 's'})` : ''}${i.openIssue ? `  [open issue ${i.openIssue}]` : ''}\n         ${i.cid}` +
  (i.suggestion ? `\n         suggested: ${i.suggestion.action}${i.suggestion.target ? ` -> ${i.suggestion.target}` : ''}: ${i.suggestion.note}` : '') +
  asked(i) +
  (i.status === 'done' && (i.outcome?.ref || i.outcome?.note) ? `\n         done: ${[i.outcome.ref, i.outcome.note].filter(Boolean).join(' · ')}` : '');

if (cmd === 'intake') {
  const cfg = config();
  const repo = coreRepo(cfg);
  const openIssues = L.openProposalIssues(repo, runGh);
  const c = L.runProposalsIntake(WS, { backfill: flag('--backfill'), openIssues });
  const q = L.readProposals(WS);
  console.log(`proposals-intake: read ${c.read} log(s)/report(s); +${c.added} idea(s)${c.fromSummaries ? ` (${c.fromSummaries} from old summaries)` : ''}, +${c.mentions} mention(s) of known ones. Queue: ${q.items.filter((i) => i.status === 'pending').length} pending, ${c.held} held back.${repo ? '' : ' (No core repo found: open issues were not checked.)'}`);
  for (const l of L.heldBackLines(c)) console.log(l);
  for (const e of c.errors) console.error(`${e.path}: ${e.error}`);
  if (c.errors.length) process.exitCode = 1;
} else if (cmd === 'list') {
  const q = L.readProposals(WS);
  const held = L.heldProposals(q);
  if (flag('--held')) console.log(held.length ? held.map((h) => `${line(h.item)}\n         held back ${h.until}`).join('\n') : 'Nothing is held back.');
  else {
    const items = q.items.filter((i) => flag('--all') || i.status === 'pending');
    items.sort((a, b) => (b.mentions?.length ?? 0) - (a.mentions?.length ?? 0));
    console.log(items.length ? items.map(line).join('\n') : 'No proposals. Sessions add them as improvement-candidates; run intake.');
    if (held.length && !flag('--all')) console.log(`${held.length} more held back, over the weekly limit: list --held`);
  }
} else if (cmd === 'admit') {
  const cid = resolveCid(rest[0]);
  try {
    L.admitProposal(WS, cid);
    console.log(`Offered ${cid}: it is pending now, over the weekly limit, and counts in the window.`);
  } catch (e) {
    fail(e.message);
  }
} else if (cmd === 'show') {
  const cid = resolveCid(rest[0]);
  const item = L.readProposals(WS).items.find((i) => i.cid === cid);
  const cfg = config();
  const issue = L.proposalIssue(item, { instance: cfg.instance?.name, instanceKind: cfg.instance?.kind ?? null });
  const abs = (rel) => path.join(WS, 'content', rel);
  console.log(
    `${line(item)}\n\nsource: ${abs(item.source.path)}\n${(item.mentions ?? []).map((m) => `mention: ${abs(m.path)}${m.date ? ` (${m.date})` : ''}`).join('\n')}` +
      `${item.draft.detail ? `\n\n--- detail\n${item.draft.detail}` : ''}\n\n--- issue text\n${issue.title}\n\n${issue.body}`,
  );
} else if (cmd === 'issue') {
  const cid = resolveCid(rest[0]);
  const cfg = config();
  const repo = coreRepo(cfg);
  const item = L.readProposals(WS).items.find((i) => i.cid === cid);
  const issue = L.proposalIssue(item, { instance: cfg.instance?.name, instanceKind: cfg.instance?.kind ?? null });
  const { rules } = loadRules(CORE);
  const scan = (text) => {
    const hits = scanText(text, rules);
    return { findings: hits.length, lines: hits.map((h) => `line ${h.line} ${h.rule} ${h.shown}`) };
  };
  console.log(`To ${repo || '(no repo)'}:\n\n${issue.title}\n\n${issue.body}`);
  if (item.posting && !flag('--again')) console.log(`\nAn earlier attempt has no recorded result: the issue may be at https://github.com/${item.posting.repo || repo}/issues.`);
  if (!flag('--yes')) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const a = (await rl.question('Open this issue? [y/N] ')).trim().toLowerCase();
    rl.close();
    if (a !== 'y') {
      console.log('Nothing posted.');
      process.exit(0);
    }
  }
  // The same strict account as the dashboard: no token for it is an error, never the active account.
  const issueGh = (args) => {
    let env;
    try {
      env = ghEnvStrict(args, { user: proposalsGhUser(cfg) });
    } catch (e) {
      return { status: 1, stdout: '', stderr: e.message };
    }
    return runGh(args, { env });
  };
  try {
    const r = L.proposalToIssue(WS, cid, { repo, runGh: issueGh, scan, instanceKind: cfg.instance?.kind ?? null, force: flag('--force'), instance: cfg.instance?.name, again: flag('--again') && item.posting ? item.posting.id || 'unknown' : undefined });
    console.log(`Opened ${r.outcome.ref}`);
  } catch (e) {
    fail(e.code === 'POSTING_UNKNOWN' ? `${e.message} Then run it again with --again.` : e.message);
  }
} else if (cmd === 'lesson') {
  const r = L.proposalToLesson(WS, resolveCid(rest[0]));
  console.log(`Queued as lesson candidate ${r.outcome.ref}: decide it in Review.`);
} else if (cmd === 'merge') {
  const r = L.mergeProposal(WS, resolveCid(rest[0]), resolveCid(rest[1]));
  console.log(`Merged into "${r.draft.title}" (${r.mentions.length} mention(s) now).`);
} else if (cmd === 'reject') {
  try {
    L.rejectProposal(WS, resolveCid(rest[0]), opt('--note') ?? '');
    console.log('Rejected.');
  } catch (e) {
    fail(e.message);
  }
} else if (cmd === 'done') {
  try {
    const r = L.markProposalDone(WS, resolveCid(rest[0]), { ref: opt('--ref') ?? '', note: opt('--note') ?? '' });
    console.log(`Done: "${r.draft.title}"${r.outcome?.ref ? ` (${r.outcome.ref})` : ''}.`);
  } catch (e) {
    fail(e.message);
  }
} else if (cmd === 'suggest') {
  try {
    if (opt('--file')) {
      const entries = JSON.parse(fs.readFileSync(path.resolve(opt('--file')), 'utf8'));
      // Each cid may be shortened like on the command line.
      const items = L.readProposals(WS).items;
      const full = (part) => items.find((i) => i.cid === part)?.cid ?? (items.filter((i) => i.cid.includes(part)).length === 1 ? items.find((i) => i.cid.includes(part)).cid : part);
      const r = L.suggestProposals(WS, entries.map((e) => ({ ...e, cid: full(e.cid), target: e.target ? full(e.target) : undefined })), { by: opt('--by') });
      console.log(`${r.applied} suggestion(s) recorded${r.errors.length ? `, ${r.errors.length} refused:` : '.'}`);
      for (const e of r.errors) console.log(`  ${e.cid}: ${e.error}`);
      if (r.errors.length) process.exitCode = 1;
    } else {
      const cid = resolveCid(rest[0]);
      if (flag('--clear')) {
        L.suggestProposal(WS, cid, null);
        console.log('Suggestion cleared.');
      } else {
        const r = L.suggestProposal(WS, cid, { action: opt('--action'), target: opt('--target') ? resolveCid(opt('--target')) : undefined, note: opt('--note') ?? '', by: opt('--by') });
        console.log(`Suggested ${r.suggestion.action}${r.suggestion.target ? ` -> ${r.suggestion.target}` : ''} for "${r.draft.title}".`);
      }
    }
  } catch (e) {
    fail(e.message);
  }
} else {
  fail(`unknown command "${cmd}" (intake, list, admit, show, issue, lesson, merge, reject, done, suggest)`);
}
