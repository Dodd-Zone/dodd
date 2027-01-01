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

/** A new name far into a file, a long beginning, and one reply in several records. */
function longAndRepeated() {
  fs.rmSync(path.join(home, 'projects'), { recursive: true });
  const rename = (name) => ({ type: 'system', content: `Session renamed to: ${name}` });
  const filler = (letters) => 'w '.repeat(letters / 2);
  const ask = user(1, 'Please count the storks in the north field');
  const long = Array.from({ length: 80 }, (_, n) => reply(n + 2, [text(filler(2000))]));

  write(id(1), 1, [ask, rename('Early'), rename('Later')]);
  write(id(2), 2, [ask, rename('Early'), ...long, rename('Latest'), reply(90, [text('Done.')]),
    result(91, 'q', 'Session renamed to: Quoted', false)]);
  write(id(3), 3, [ask, rename('Early'), ...long, rename('Middle'), ...long]);
  write(id(4), 4, [user(1, filler(300_000), { isMeta: true }), ask]);
  write(id(5), 5, [user(1, `Count the herons in this list ${filler(600_000)}`), reply(2, [text('None.')])]);
  write(id(6), 6, [user(1, filler(9_000_000), { isMeta: true }), ask]);

  const list = new Map(run().answer.map((row) => [row.sessionId, row.label]));
  assert.deepEqual([...list.keys()], [id(5), id(4), id(3), id(2), id(1)], 'the plain list shows long beginnings, up to its limit');
  assert.deepEqual(run().answer, run('--by', 'all').answer);
  assert.match(list.get(id(5)), /^Count the herons/);
  const tree = new Map(run('--tree').answer.rows.map((row) => [row.sessionId, row.label]));
  const found = new Map(run('--filter', 'storks').answer.map((row) => [row.sessionId, row.label]));
  for (const [n, name] of [[1, 'Later'], [2, 'Latest']]) {
    assert.deepEqual([list.get(id(n)), tree.get(id(n)), found.get(id(n)), run('--detail', id(n)).answer.label], [name, name, name, name]);
  }
  // Between the two ends of a large file, list and tree don't look.
  assert.deepEqual([list.get(id(3)), tree.get(id(3)), found.get(id(3)), run('--detail', id(3)).answer.label], ['Early', 'Early', 'Middle', 'Middle']);

  const used = (n, messageId, usage, more = {}) => ({ type: 'assistant', timestamp: at(n), message: { id: messageId, role: 'assistant', content: [text('storks')], usage }, ...more });
  const usage = (input, output) => ({ input_tokens: input, output_tokens: output, cache_creation_input_tokens: 2, cache_read_input_tokens: 3 });
  write(id(7), 7, [
    ask,
    used(2, 'msg_a', usage(10, 1)),
    result(3, 'a', 'between two records of one reply', false),
    used(4, 'msg_a', usage(10, 50)),
    used(5, 'msg_a', undefined),
    used(6, undefined, usage(100, 7), { requestId: 'req_b' }),
    used(7, undefined, usage(100, 7), { requestId: 'req_b' }),
    used(8, undefined, usage(1000, 9)),
    used(9, undefined, usage(1000, 9)),
  ]);
  const wanted = { input: 2110, output: 75, cacheCreation: 8, cacheRead: 12, total: 2205 };
  assert.deepEqual(run('--detail', id(7)).answer.tokens, wanted);
  assert.deepEqual(run('--filter', 'storks').answer.find((row) => row.sessionId === id(7)).tokens, wanted);

  write(path.join(id(7), 'subagents', 'agent-two'), 1, [used(1, 'msg_c', usage(5, 1), { isSidechain: true }), used(2, 'msg_c', usage(5, 4), { isSidechain: true })]);
  assert.deepEqual(run('--detail', 'agent-two', '--tree').answer.tokens, { input: 5, output: 4, cacheCreation: 2, cacheRead: 3, total: 14 });
}

/** The name Claude Code gave, in its own record and in the old one. */
function givenNames() {
  fs.rmSync(path.join(home, 'projects'), { recursive: true });
  const given = (customTitle, more = {}) => ({ type: 'custom-title', customTitle, ...more });
  const old = (name) => ({ type: 'system', content: `Session renamed to: ${name}` });
  const ask = user(10, 'Please count the storks in the north field');
  const long = Array.from({ length: 80 }, (_, n) => reply(n + 20, [text('w '.repeat(1000))]));
  const sessions = [
    [[ask, old('Heron')], 'Heron'],
    [[ask, given('Heron')], 'Heron'],
    [[ask, old('Heron'), given('Egret')], 'Egret'],
    [[ask, given('Heron'), old('Egret')], 'Egret'],
    [[given('Heron'), ask, given('Heron'), given('Egret'), given('Egret')], 'Egret'],
    [[ask, given('Heron'), given(''), given('  '), given(7), given(null)], 'Heron'],
    [[ask, given(`Camera ${KEY}`)], 'Camera •••'],
    [[ask, given('[T3 Code: scheduled task "x" sent this prompt] Heron')], 'Heron'],
    [[ask, given('x'.repeat(300))], 'x'.repeat(240)],
  ];
  // The same far into a large file, where list and tree find the name at the end.
  for (const [records, name] of sessions.slice(0, 6)) sessions.push([[ask, ...long, ...records], name]);
  sessions.push([[ask, ...long, given('Egret'), result(150, 'a', '{"customTitle":"Quoted"} Session renamed to: Quoted', false)], 'Egret']);
  sessions.push([[ask, given('Heron'), ...long, { type: 'ai-title', aiTitle: 'Guessed' }], 'Heron']);
  sessions.push([[ask, { type: 'system', content: '<local-command-stdout>Session renamed to: Heron</local-command-stdout>' }], 'Heron']);
  sessions.push([[ask, given('Heron'), { type: 'system', subtype: 'away_summary', content: 'We read "Session renamed to: Quoted" records.' }], 'Heron']);
  sessions.forEach(([records], n) => write(id(n), n, records));

  const list = run('--limit', '100').answer;
  const tree = run('--tree').answer.rows;
  const found = run('--filter', 'storks', '--limit', '100').answer;
  sessions.forEach(([, name], n) => {
    const shown = [list, tree, found].map((rows) => rows.find((row) => row.sessionId === id(n))?.label);
    assert.deepEqual([...shown, run('--detail', id(n)).answer.label], [name, name, name, name], `session ${n}`);
  });
  assert.deepEqual(run('--filter', 'egret').answer, [], 'the search reads what was said, not the name');

  // A name across the end of the first 64 KB, in a file of nearly twice that size.
  const size = (records) => Buffer.byteLength(records.map((r) => `${JSON.stringify({ sessionId: id(49), cwd: home, entrypoint: 'cli', ...r })}\n`).join(''));
  const fill = (bytes) => { const one = (n) => reply(20, [text('w'.repeat(n))]); return one(bytes - size([one(0)])); };
  const across = [ask, fill(65_450 - size([ask])), given('Heron')];
  write(id(49), 49, [...across, fill(131_040 - size(across))]);
  assert.equal(fs.statSync(path.join(home, 'projects', '-work', `${id(49)}.jsonl`)).size, 131_040);
  assert.deepEqual([run('--limit', '100').answer, run('--tree').answer.rows].map((all) => all.find((row) => row.sessionId === id(49)).label), ['Heron', 'Heron']);

  // Between the first and the last 64 KB: list and tree miss it, search and the opened session show it.
  write(id(50), 50, [ask, given('Early'), ...long, given('Middle'), ...long]);
  write(id(51), 51, [ask, ...long, given('Middle'), ...long]);
  const rows = (args, n) => { const all = run(...args).answer; return (all.rows ?? all).find((row) => row.sessionId === id(n))?.label; };
  for (const [n, atEnds] of [[50, 'Early'], [51, ask.message.content]]) {
    const labels = [[], ['--tree'], ['--filter', 'storks']].map((args) => rows(args, n));
    assert.deepEqual([...labels, run('--detail', id(n)).answer.label], [atEnds, atEnds, 'Middle', 'Middle']);
  }

  // Nothing but the name comes from such a record.
  fs.rmSync(path.join(home, 'projects'), { recursive: true });
  const facts = () => {
    const { label, mtime, sizeBytes, totalLines, ...row } = run('--detail', id(1)).answer;
    return { ...row, treeStart: run('--tree').answer.rows[0].startTime, subagentStart: run('--tree').answer.rows[0].children[0].startedAt };
  };
  const session = [ask, reply(11, [text('Two.')])];
  const task = [user(12, 'Measure the ledge', { isSidechain: true })];
  write(id(1), 1, session);
  write(path.join(id(1), 'subagents', 'agent-one'), 1, task);
  const without = facts();
  const stamped = (n) => given('Heron', { timestamp: at(n), uuid: 'u', cwd: '/elsewhere' });
  write(id(1), 1, [stamped(1), ...session, stamped(99)]);
  write(path.join(id(1), 'subagents', 'agent-one'), 1, [stamped(1), ...task]);
  assert.deepEqual(facts(), without);

  // A file with nothing but such records is no session.
  fs.rmSync(path.join(home, 'projects'), { recursive: true });
  write(id(2), 2, [stamped(1), stamped(2)]);
  assert.deepEqual([run().answer, run('--all').answer, run('--tree').answer], [[], [], { rows: [], unreadable: 0, broken: 0 }]);
  assert.equal(run('--detail', id(2)).status, 2);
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
  longAndRepeated();
  givenNames();
  await forTheOthers();
  console.log('claude-sessions selftest: ok');
} finally {
  fs.rmSync(home, { recursive: true, force: true });
}
