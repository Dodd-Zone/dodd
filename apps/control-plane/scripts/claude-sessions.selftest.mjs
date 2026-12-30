// Self-test for claude-sessions.cjs, started as the program it is over a made-up home, and for what the other readers
// take from sessions-shared.cjs. Run in apps/control-plane:
//   node scripts/claude-sessions.selftest.mjs

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const shared = createRequire(import.meta.url)('./sessions-shared.cjs');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-claude-sessions-'));
const id = (n) => `c1aude00-0000-4000-8000-${String(n).padStart(12, '0')}`;
const at = (n) => new Date(Date.parse('2026-12-01T08:00:00Z') + n * 1000).toISOString();
// Put together here, so that no text of this file looks like a key.
const KEY = ['gh', 'p_', 'a1B2'.repeat(9)].join('');

const user = (n, content, more = {}) => ({ type: 'user', timestamp: at(n), message: { role: 'user', content }, ...more });
const reply = (n, content, more = {}) => ({ type: 'assistant', timestamp: at(n), message: { role: 'assistant', model: 'claude-opus-5-6', content }, ...more });
const text = (words) => ({ type: 'text', text: words });
const call = (callId, command) => ({ type: 'tool_use', id: callId, name: 'Bash', input: { command } });
const result = (n, callId, content, isError) => user(n, [{ type: 'tool_result', tool_use_id: callId, content, is_error: isError }]);

/** Writes a session file, last changed `n` seconds after the first one. A record that is a text goes in as it is. */
function write(name, n, records) {
  const file = path.join(home, 'projects', '-work', `${name}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const line = (r) => (typeof r === 'string' ? r : JSON.stringify({ sessionId: name, cwd: home, entrypoint: 'cli', ...r }));
  fs.writeFileSync(file, records.map((r) => `${line(r)}\n`).join(''));
  fs.utimesSync(file, new Date(at(n)), new Date(at(n)));
  return file;
}

function run(...args) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [path.join(import.meta.dirname, 'claude-sessions.cjs'), ...args], {
    encoding: 'utf8', windowsHide: true, env: { ...process.env, CLAUDE_CONFIG_DIR: home },
  });
  assert.ok(!(stdout + stderr).includes(KEY), `${args.join(' ')} prints a secret`);
  return { status, stderr, answer: stdout ? JSON.parse(stdout) : null };
}
const ids = (rows) => rows.map((row) => row.sessionId);

async function program() {
  assert.equal(run().status, 1, 'no folder "projects"');
  assert.match(run().stderr, /^Cannot read .*projects: /);

  write(id(1), 1, [user(1, 'Count the puffins on the northern cliff, please'), reply(2, [text('Forty puffins.')])]);
  write(id(2), 2, [
    'null', '{"torn":', '7',
    user(1, `Use ${KEY} for the puffin camera on the cliff`),
    reply(2, [text('One.'), text(`password: ${KEY} and more\nTwo.`), call('a', `look ${KEY}`), call('b', 'ls')]),
    result(3, 'a', `no ${KEY}`, true),
    result(4, 'b', "The user doesn't want to proceed with this tool use.", true),
    reply(5, [text('Done.')]),
    user(6, '<bash-input>git status</bash-input>'),
    { type: 'system', content: `Session renamed to: Camera ${KEY}` },
  ]);
  write(id(3), 3, [user(1, '[T3 Code: scheduled task "tern watch" sent this message, not the user.]\n\nLook after the terns in the evening')]);
  write(id(4), 4, [user(1, 'hello')]);
  write(id(5), 5, ['null']);
  write(path.join(id(1), 'subagents', 'agent-one'), 6, [user(1, 'Measure the ledge', { isSidechain: true }), reply(2, [text('Two metres.')], { isSidechain: true })]);
  fs.writeFileSync(path.join(home, 'projects', '-work', id(1), 'subagents', 'agent-one.meta.json'), '{"finished":true}');

  // A line that is null or torn stops neither its file nor the others.
  assert.deepEqual(ids(run().answer), [id(3), id(2), id(1)]);
  assert.deepEqual(ids(run('--all').answer), [id(4), id(3), id(2), id(1)]);
  assert.deepEqual(ids(run('--by', 'agents').answer), [id(3)]);
  assert.deepEqual(ids(run('--limit', '1', '--by', 'me').answer), [id(2)], 'the limit counts what was asked for');
  const [terns, camera] = run().answer;
  assert.equal(terns.label, 'Look after the terns in the evening');
  assert.equal(camera.label, 'Camera •••');

  const puffin = run('--filter', 'puffin').answer;
  assert.deepEqual(puffin.map((r) => [r.sessionId, r.matchCount, r.matchScore, r.matchIn]), [[id(1), 2, 5, 'you'], [id(2), 1, 3, 'you']]);
  assert.match(puffin[0].matchSnippet, /the \*\*puffin\*\*s on/);
  assert.deepEqual(run('--filter', 'puffin PUFFIN').answer, puffin, 'a word given twice counts once');
  assert.deepEqual(run('--filter', 'puffin terns').answer, []);
  assert.deepEqual(ids(run('--filter', KEY).answer), [id(2)]);

  const tree = run('--tree').answer;
  assert.deepEqual([ids(tree.rows), tree.unreadable, tree.broken], [[id(1), id(2), id(3), id(4)], 0, 1]);
  assert.deepEqual(tree.rows[0].children.map((c) => [c.id, c.title, c.outcome]), [['agent-one', 'Measure the ledge', null]]);

  const { answer } = run('--detail', id(2), '--tree');
  assert.deepEqual(answer.messages.map((m) => m.role), ['user', 'assistant', 'user']);
  assert.deepEqual(answer.messages[1].parts.map((p) => p.text ?? p.calls), ['One.\n\npassword: •••\nTwo.', { Bash: 2 }, 'Done.']);
  assert.deepEqual([answer.messages[2].text, answer.messages[2].command], ['! git status', true]);
  assert.deepEqual(answer.toolSummary, [{ name: 'Bash', count: 2, errors: 2, blocked: 1 }]);
  assert.equal(answer.toolCalls[0].result, 'no •••');
  assert.equal(answer.totalLines, 10);
  assert.equal(run('--detail', 'agent-one', '--tree').answer.parent, id(1));
  assert.match(run('--detail', 'nobody').stderr, /^Session nobody not found under /);
  const broken = run('--detail', id(5));
  assert.deepEqual([broken.status, broken.stderr], [2, `Failed to read session ${id(5)}\n`]);

  if (process.platform === 'win32' || process.getuid() === 0) return; // neither links without a right nor closed files there
  const outside = path.join(home, 'outside.jsonl');
  fs.renameSync(write(id(6), 6, [user(1, 'This one lies outside of the folder of sessions')]), outside);
  fs.symlinkSync(outside, path.join(home, 'projects', '-work', `${id(6)}.jsonl`));
  fs.chmodSync(write(id(7), 7, [user(1, 'This one can be opened by nobody at all')]), 0);
  assert.deepEqual(ids(run().answer), [id(3), id(2), id(1)]);
  assert.equal(run('--tree').answer.unreadable, 1);
  assert.equal(run('--detail', id(6)).status, 2);
  assert.equal(run('--detail', id(7)).status, 1, 'there, but closed: not "not found"');
}

const TITLES = [
  // The value behind a secret's name goes, wherever the lines and parts of the message end.
  ['Look here password:\nheronvalue then more words to read', 'Look here password: •••'],
  [[text('Look here password:'), text('heronvalue then more words to read')], 'Look here password: •••'],
  ['Set TOKEN=\nheronvalue then more words to read', 'Set TOKEN= ••• then more words to read'],
  ['Look here password: heronvalue\nand then the pelican list please', 'Look here password: •••'],
  ['Look at this list\nAPI_TOKEN    heronvalue\nand say what it is', 'Look at this list API_TOKEN ••• and say what it is'],
  // The name of a schedule may hold a line break.
  ['[T3 Code: scheduled task "Nightly\npelican" sent this prompt] Please count the storks in the north field', 'Please count the storks in the north field'],
  ['[T3 Code: scheduled task "Nightly" sent\nthis prompt] Please count the storks in the north field', 'Please count the storks in the north field'],
];
const NAMES = [['Session renamed to:Tight', 'Tight'], ['Session renamed to:\nHeron plan', 'Heron plan'], ['Session renamed to: Plain\nmore', 'Plain']];
/** Texts of several lines that are shown in one: a value alone on its line goes, a sentence or a command stays. */
const LINES = [
  ['echo "Enter the password:"\ncd /w/app\npnpm run pelican\ngit status', 'echo "Enter the password:" cd /w/app pnpm run pelican git status'],
  ['grep -n "password:"\nls pelican', 'grep -n "password:" ls pelican'],
  ['export TOKEN=\nnode pelican.mjs --all', 'export TOKEN= node pelican.mjs --all'],
  ['Check failed, password:\nthe pelican job needs a look', 'Check failed, password: the pelican job needs a look'],
  ['The page has a field password:\nPlease make the pelican button green and write a test for it', 'The page has a field password: Please make the pelican button green and write a test for it'],
  ['login --password\nval7', 'login --password •••'],
  ['login --password \r\n  val7\r\nls pelican', 'login --password ••• ls pelican'],
  ['Look here password:\nheronvalue', 'Look here password: •••'],
  ['--password\nval8 fix the rows', '--password ••• fix the rows'],
  ['Look here password: heronvalue and more\nls pelican', 'Look here password: ••• ls pelican'],
];
const started = (job) => `Read the file /w/jobs/${job}/prompt.md and follow all instructions in it exactly. Today's date is 2026-11-02 (x).`;

/** Texts and the answers wanted for them, in every mode that shows them. All that differ are told at once. */
function examples() {
  fs.rmSync(path.join(home, 'projects'), { recursive: true });
  const found = [];
  const wanted = [];
  const check = (what, is, want) => { found.push([what, is]); wanted.push([what, want]); };

  const messages = [...TITLES.map(([content, label]) => [[user(1, content)], label]),
    ...NAMES.map(([content, label]) => [[user(1, 'Please count the storks in the north field'), { type: 'system', content }], label])];
  messages.forEach(([records], n) => write(id(n), n, records));
  const asked = [['list', run('--all').answer], ['search', run('--all', '--filter', 'e').answer], ['tree', run('--tree').answer.rows]];
  messages.forEach(([, label], n) => {
    for (const [mode, rows] of asked) check(`${mode} ${n}`, rows.find((row) => row.sessionId === id(n))?.label, label);
    check(`detail ${n}`, run('--detail', id(n)).answer.label, label);
  });

  // The title of a subagent: from its task, and from its description.
  const [split, , token] = TITLES;
  write(path.join(id(0), 'subagents', 'agent-task'), 1, [user(1, split[0])]);
  write(path.join(id(0), 'subagents', 'agent-told'), 1, [user(2, 'x')]);
  fs.writeFileSync(path.join(home, 'projects', '-work', id(0), 'subagents', 'agent-told.meta.json'), JSON.stringify({ description: token[0] }));
  const told = token[1].replace('= ', '=\n'); // a description keeps its line breaks
  check('subagents', run('--tree').answer.rows[0].children.map((c) => c.title), [split[1], told]);
  check('subagent in full', run('--detail', 'agent-task', '--tree').answer.label, split[1]);
  write(path.join(id(1), 'subagents', 'agent-slash'), 1, [user(1, '<command-name>/review</command-name><command-args>the rows</command-args>')]);
  check('slash command as a task', [run('--tree').answer.rows[1].children[0].title, run('--detail', 'agent-slash', '--tree').answer.label], ['/review the rows', '/review the rows']);

  // Everything else that puts lines or parts side by side.
  const blocks = (...texts) => texts.map(text);
  write(id(50), 50, [
    reply(2, [call('a', 'ls'), call('b', 'ls'), call('c', 'ls')]),
    result(3, 'a', blocks('Exit code 1 password:', 'heronvalue comes here'), true),
    result(3, 'b', blocks('Set TOKEN=', 'heronvalue then more'), true),
    result(3, 'c', 'first line\npassword: heronvalue\nlast line', true),
    reply(4, [text('Set TOKEN='), text('heronvalue')]),
  ]);
  const { answer } = run('--detail', id(50));
  check('results', answer.toolCalls.map((c) => c.result), ['Exit code 1 password: •••', 'Set TOKEN= ••• then more', 'first line password: ••• last line']);
  check('reply', answer.messages[0].parts.at(-1).text, 'Set TOKEN=\n\n•••');
  check('snippet', run('--filter', 'look here').answer.find((row) => row.sessionId === id(0)).matchSnippet, '**Look** **here** password: •••');

  write(id(53), 53, [user(1, 'Look at the shop'), reply(2, [call('a', 'store gannet\ntokens:\n1. zorb1\n2. zorb2')])]);
  const [{ matchSnippet }] = run('--all', '--filter', 'gannet').answer;
  check('snippet of a call with a list', [matchSnippet.includes('**gannet**'), /zorb\d/.test(matchSnippet)], [true, false]);

  const address = `https://example.org/${'heron/'.repeat(9)}overview`;
  for (const [below, shown] of [['pin=481516', 'pin=•••'], ['2026-12-30', '2026-12-30']]) {
    write(id(54), 54, [user(1, `${address}\n${below}`)]);
    check('a line below a long address in a title', run('--detail', id(54)).answer.label.replace(/\s+/g, ' '), `${address} ${shown}`);
  }
  write(id(54), 54, [user(1, `See https://example.org/heron?access_token=${'t5Yb'.repeat(10)}\nnotes/heron2/result-b.md`)]);
  check('a file below a hidden value in a title', run('--detail', id(54)).answer.label.replace(/\s+/g, ' '), 'See https://example.org/heron?access_token=••• notes/heron2/result-b.md');

  const inLines = LINES.map(([lines]) => lines);
  write(id(51), 51, [reply(1, inLines.map((lines, n) => call(n, lines))), ...inLines.map((lines) => user(2, lines)), ...inLines.map((lines) => user(3, `<ci-monitor-event>${lines}</ci-monitor-event>`))]);
  const several = run('--detail', id(51), '--tree', '--filter', 'pelican').answer;
  LINES.forEach(([, line], n) => {
    check(`input ${n}`, several.toolCalls[n].input, line);
    check(`input in the timeline ${n}`, several.messages[0].parts[0].list[n].input, line);
    check(`message ${n}`, [several.userMessages[n].content, several.userMessages[n].isMatching], [line, line.includes('pelican')]);
    check(`notice ${n}`, several.messages.filter((m) => m.kind === 'notice')[n].summary, line);
  });

  write(id(52), 52, [user(1, '<bash-input>login --password\nval7\nls pelican</bash-input>'), user(2, '<command-name>/login</command-name><command-args>--password\nval7</command-args>')]);
  check('commands', run('--detail', id(52), '--tree').answer.userMessages.map((m) => m.content), ['! login --password\n•••\nls pelican', '/login --password\n•••']);

  write(id(60), 60, [user(1, `${started('one')} ${started('two')}`)]);
  write(id(61), 61, [user(1, 'See .dodd/jobs/prompts/late.md and services/jobs/definitions/first/prompt.md')]);
  check('job with --tree', run('--detail', id(60), '--tree').answer.job, 'one');
  check('job', run('--detail', id(61)).answer.job, 'first');

  for (const handover of ['Context handoff (x): Provider context handoff.\nThread: thread:delegated-task:7', 'Context handoff (x): Provider context handoff.  Thread: thread:delegated-task:7',
    'Context handoff (x)Provider context handoff.Thread:thread:delegated-task:7', 'Context handoff (x):\nFrom thread\nthread:delegated-task:7',
    'Context handoff (x).\n12 handoff records; {threadId:"thread:delegated-task:7"', 'Context handoff (x).12 handoff records; {threadId:"thread:delegated-task:7"']) {
    check(handover, shared.startedBy(handover), 'agent');
  }
  check('another thread', shared.startedBy('Context handoff (x). Thread: thread:7'), 'me');
  assert.deepEqual(found, wanted);
}

/** What codex-sessions.cjs and agy-sessions.cjs rely on. */
async function forTheOthers() {
  const file = path.join(home, 'lines.txt');
  const lines = ['ä'.repeat(40_000), 'b\u2028c', '', 'd'.repeat(70_000), 'end'];
  fs.writeFileSync(file, lines.join('\n'));
  const head = shared.readHead(file, 90_000);
  assert.deepEqual([...head, ...shared.linesAfter(file, head.length)], lines, 'no line is lost between the two, and none comes twice');
  fs.writeFileSync(file, 'a\r\nb\rc\n\nd');
  assert.deepEqual(await Array.fromAsync(shared.linesOf(file)), ['a', 'b', 'c', '', 'd']);
  await assert.rejects(Array.fromAsync(shared.linesOf(path.join(home, 'none'))));
  fs.writeFileSync(file, '{"n":1}\n[2]\n3\nnull\n{"torn');
  assert.deepEqual(shared.readTail(file, fs.statSync(file).size), [[2], { n: 1 }]);

  let running = 0;
  let most = 0;
  const doubled = await shared.processInChunks([3, 1, 0, 2], 2, async (n) => {
    most = Math.max(most, ++running);
    await new Promise((done) => setTimeout(done, n * 5));
    running--;
    if (n === 1) throw new Error('one fails');
    return n ? n * 2 : null;
  });
  assert.deepEqual([doubled, most], [[6, 4], 2]);

  const run = { type: 'tools', calls: { Read: 250 } };
  const calls = Array.from({ length: 250 }, (_, n) => ({ id: n, error: false, blocked: false }));
  for (const c of calls) shared.intoRun(run, c);
  calls[240].error = true; // known only after the call was handed over
  const entry = { role: 'assistant', timestamp: null, parts: [{ type: 'text', ...shared.spokenPart(`see ${KEY}`) }, { type: 'text', text: 'as it is', truncated: false }, run] };
  const [first, ...rest] = shared.capTimeline(Array(601).fill(entry));
  assert.deepEqual(first.parts.slice(0, 2), [{ type: 'text', text: 'see •••' }, { type: 'text', text: 'as it is', truncated: false }]);
  assert.deepEqual([first.parts[2].list.length, first.parts[2].list.at(-1)], [101, calls[240]]);
  assert.deepEqual([rest.length, rest[59]], [600, { role: 'gap', omitted: 1 }]);

  const row = { sessionId: 'x', mtime: at(1), extra: 1, messages: [], search: null };
  assert.deepEqual(shared.finishList([null, row, { mtime: at(2) }], shared.parseArgs([]), false), [{ sessionId: 'x', mtime: at(1), extra: 1 }]);
  assert.deepEqual(['a', '[T3 Code: the agent in T3 thr…'].map(shared.withoutT3Note), ['a', '']);
  const started = performance.now();
  shared.titleOf('x'.repeat(1 << 20));
  shared.topWords(['x'.repeat(1 << 20)]);
  assert.ok(performance.now() - started < 3000, 'a megabyte in one word stays quick');
}

try {
  await program();
  examples();
  await forTheOthers();
  console.log('claude-sessions selftest: ok');
} finally {
  fs.rmSync(home, { recursive: true, force: true });
}
