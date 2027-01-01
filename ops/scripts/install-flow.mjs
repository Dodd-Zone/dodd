#!/usr/bin/env node
// Walks a user's whole way through Dodd on this machine: install with the public command, doctor, start, the dashboard
// in real browsers, the MCP tools, the agent programs, jobs, packs, update, rollback and removal. Made for a clean macOS
// machine (.github/workflows/macos-flow.yml); it also runs on Linux, not on Windows.
//
//   node ops/scripts/install-flow.mjs --out <new folder> [--from <folder>] [--only <id,id,...>]
//
// --from  a folder with a built release (tarball, .dodd-release.json, SHA256SUMS): tests that build. Without it, the
//         newest release is installed from GitHub, as a user gets it.
// --only  only these checks, with what they need before them.
//
// It works in a home folder of its own under --out, with a space and an accent in its name. It installs programs from npm
// there, uses the ports 38472 to 38674 and ends processes: run it on a throwaway machine, never beside a Dodd in use.
// Every check goes on after a failure of another one; a check whose ground is missing is "skipped". Results: the console,
// <out>/results.json, <out>/logs/ and, in GitHub Actions, the summary. Exit 0 when nothing failed or was skipped, else 1.
//
// FLOW_PLAYWRIGHT: a folder with playwright-core in its node_modules, and its browsers installed. Without it the browser
// checks fail. FLOW_GITHUB_TOKEN: used only when GitHub's limit for calls without a login is reached (machines share it).
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { onlyFromPath } from '../../packages/core-lib/src/program-paths.mjs';

onlyFromPath(); // git and the like come from PATH, never from the folder this runs in

const { values } = parseArgs({ options: { out: { type: 'string' }, from: { type: 'string' }, only: { type: 'string' } } });
if (!values.out) { console.error('usage: node ops/scripts/install-flow.mjs --out <new folder> [--from <folder>] [--only <id,...>]'); process.exit(2); }
const OUT = path.resolve(values.out);
if (fs.existsSync(OUT) && fs.readdirSync(OUT).length) { console.error(`${OUT} is not empty`); process.exit(2); }
const FROM = values.from ? path.resolve(values.from) : null;
const MAC = process.platform === 'darwin';
const NPM = 'https://registry.npmjs.org/';
const REPO = 'Dodd-Zone/dodd';

const LOGS = path.join(OUT, 'logs'), SHIMS = path.join(OUT, 'shims'), OPENED = path.join(OUT, 'opened.txt');
const HOME = path.join(OUT, 'home of Zoë'), BIN = path.join(HOME, '.npm-global', 'bin');
for (const dir of [LOGS, SHIMS, HOME, path.join(OUT, 'pictures')]) fs.mkdirSync(dir, { recursive: true });
// What `dodd open` calls: writes the address down in place of opening a browser.
for (const name of ['open', 'xdg-open']) fs.writeFileSync(path.join(SHIMS, name), `#!/bin/sh\necho "$@" >> '${OPENED}'\n`, { mode: 0o755 });

const TOKEN = process.env.FLOW_GITHUB_TOKEN;
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(DODD|JARVIS|CLAUDE|CODEX|FLOW|GITHUB|GH|ACTIONS|RUNNER|AGY|ANTIGRAVITY|GEMINI|CI$|npm_)/.test(k)));
Object.assign(env, { HOME, PATH: [SHIMS, BIN, process.env.PATH].join(path.delimiter), npm_config_registry: NPM, npm_config_prefix: path.join(HOME, '.npm-global'), NO_COLOR: '1' });

const ORG = path.join(HOME, 'dodd'), WS = path.join(ORG, 'dodd'), CORE = path.join(ORG, 'dodd-core'), PORT = 38472;
const results = [], state = {};
let current = 'start';

const log = (text) => { fs.appendFileSync(path.join(LOGS, `${current}.txt`), `${text}\n`); };
const tail = (text, n = 12) => text.trim().split('\n').slice(-n).join('\n');

/** Runs a program to its end; its output goes to the check's log. Fails on another exit code than `codes`. */
async function run(cmd, args, { cwd = HOME, codes = [0], timeoutMs = 300_000, input, more = {} } = {}) {
  log(`$ ${[cmd, ...args].join(' ')}   (in ${cwd})`);
  const child = spawn(cmd, args, { cwd, env: { ...env, ...more }, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
  let stdout = '', stderr = '', late = false;
  child.stdout.on('data', (d) => { stdout += d; });
  child.stderr.on('data', (d) => { stderr += d; });
  child.stdin.on('error', () => {});
  child.stdin.end(input ?? '');
  const closed = new Promise((done) => child.on('close', done));
  const timer = setTimeout(() => { late = true; try { process.kill(-child.pid, 'SIGKILL'); } catch { /* gone */ } }, timeoutMs);
  // `exit`, not `close`: a dashboard started in the background may keep the pipes open.
  const code = await new Promise((done, fail) => { child.on('exit', (c, s) => done(c ?? s)); child.on('error', fail); });
  clearTimeout(timer);
  await Promise.race([closed, sleep(1000)]);
  const text = `${stdout}${stderr}`;
  log(`${text}\n[exit ${code}]\n`);
  assert.ok(!late, `${path.basename(cmd)} ${args.join(' ')} did not end in ${timeoutMs / 1000} s:\n${tail(text)}`);
  if (codes) assert.ok(codes.includes(code), `${path.basename(cmd)} ${args.join(' ')} ended with ${code}:\n${tail(text)}`);
  return { code, stdout, stderr, text };
}
const dodd = (args, options = {}) => run('dodd', args, { cwd: WS, ...options });
const until = async (what, look, ms = 60_000, every = 500) => {
  let last;
  for (const end = Date.now() + ms; Date.now() < end; await sleep(every)) {
    try { const found = await look(); if (found) return found; } catch (e) { last = e; }
  }
  throw new Error(`waited ${ms / 1000} s for ${what}${last ? `: ${last.message}` : ''}`);
};
const portOpen = (port) => new Promise((done) => {
  const s = net.connect({ host: '127.0.0.1', port }, () => { s.destroy(); done(true); });
  s.on('error', () => done(false));
});
const status = async (options = {}) => JSON.parse((await dodd(['status', '--json'], { codes: [0, 3], ...options })).stdout);
const files = (dir) => fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).map((f) => path.join(dir, f)).filter((f) => fs.statSync(f).isFile()) : [];
const fileWith = (dir, text) => files(dir).find((f) => f.endsWith('.md') && fs.readFileSync(f, 'utf8').includes(text));
const setConfig = (ws, change) => { const f = path.join(ws, 'dodd.config.yaml'); fs.writeFileSync(f, change(fs.readFileSync(f, 'utf8'))); };
const processes = () => spawnSync('ps', ['-axww', '-o', 'pid=,ppid=,command='], { encoding: 'utf8', maxBuffer: 1 << 26 }).stdout.split('\n')
  .map((l) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l)).filter(Boolean).map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), command: m[3] }));
/** Dodd's own processes: what status names, everything below it, and whatever names the folder in its command. */
const ours = async (org, pids = []) => {
  const rows = processes(), all = new Set([...pids, ...rows.filter((r) => r.command.includes(org) && !r.command.includes('install-flow')).map((r) => r.pid)]);
  for (let before = -1; before !== all.size;) { before = all.size; for (const r of rows) if (all.has(r.ppid)) all.add(r.pid); }
  return rows.filter((r) => all.has(r.pid) && r.pid !== process.pid);
};

/** Dodd's own logs, beside the ones of the checks; again before the check that deletes them. */
const keepLogs = () => {
  for (const ws of [WS, path.join(HOME, 'second org', 'dodd'), path.join(HOME, 'older org', 'dodd'), path.join(OUT, 'new user', 'dodd', 'dodd')]) for (const from of ['logs', 'jobs/logs', 'updates']) if (fs.existsSync(path.join(ws, '.dodd', from))) fs.cpSync(path.join(ws, '.dodd', from), path.join(LOGS, path.relative(OUT, path.dirname(ws)).replaceAll(path.sep, ' - '), from), { recursive: true });
};

const CHECKS = [];
const check = (id, title, needs, body) => CHECKS.push({ id, title, needs, body });

/** A call to the MCP server as an agent program makes it. */
async function mcp(method, params = {}, port = PORT + 2) {
  const res = await fetch(`http://127.0.0.1:${port}/mcp/claude-code`, { method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(30_000) });
  const text = await res.text();
  log(`MCP ${method} ${params.name ?? ''} -> ${res.status} ${text.slice(0, 1500)}`);
  const data = text.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5)).join('') || text;
  const answer = JSON.parse(data);
  assert.ok(!answer.error, `MCP ${method}: ${JSON.stringify(answer.error)}`);
  return answer.result;
}
async function tool(name, args) {
  const r = await mcp('tools/call', { name, arguments: args });
  const text = r.content?.map((c) => c.text).join('') ?? '';
  assert.ok(!r.isError, `${name}: ${text.slice(0, 400)}`);
  try { return JSON.parse(text); } catch { return text; }
}
async function trigger(job) {
  const res = await fetch(`http://127.0.0.1:${PORT}/api/jobs/${job}/trigger`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(180_000) });
  const text = await res.text();
  log(`job ${job} -> ${res.status} ${text.slice(0, 1500)}`);
  assert.equal(res.status, 200, `${job}: ${text.slice(0, 300)}`);
  return JSON.parse(text);
}
const completed = (job, { result }) => assert.equal(result?.status, 'success', `${job} did not complete: ${result?.error}: ${result?.logPath && fs.existsSync(result.logPath) ? tail(fs.readFileSync(result.logPath, 'utf8'), 6) : ''}`);

/** setup, without a GitHub login; when the machine's address has used up GitHub's free calls, once more with one. */
async function setup(cmd, args, options = {}) {
  const first = await run(cmd, args, { codes: null, timeoutMs: 600_000, ...options });
  if (first.code === 0) return 'without a GitHub login';
  assert.ok(/rate limit/i.test(first.text) && TOKEN, `setup ended with ${first.code}:\n${tail(first.text, 20)}`);
  await run(cmd, args, { timeoutMs: 600_000, ...options, more: { ...options.more, GH_TOKEN: TOKEN } });
  return "with a login: GitHub's free calls of this address were used up";
}
const api = async (what) => {
  const res = await fetch(`https://api.github.com/repos/${REPO}/${what}`, { headers: { accept: 'application/vnd.github+json', ...(TOKEN ? { authorization: `Bearer ${TOKEN}` } : {}) } });
  assert.ok(res.ok, `GitHub answered ${res.status} for ${what}`);
  return res.json();
};
const above = (a, b) => a.split('.').map(Number).reduce((d, n, i) => d || n - Number(b.split('.')[i]), 0) > 0;
const versionOf = (org) => JSON.parse(fs.readFileSync(path.join(org, 'dodd-core', 'package.json'), 'utf8')).version;

// ---------------------------------------------------------------- install
check('machine', 'What this machine is', [], async () => {
  const bash = (await run('/bin/bash', ['--version'])).stdout.split('\n')[0];
  fs.writeFileSync(path.join(OUT, 'Case.txt'), '');
  const anyCase = fs.existsSync(path.join(OUT, 'case.TXT'));
  if (MAC) assert.match(bash, /version 3\.2/, "Apple's bash is not 3.2 here");
  return `${MAC ? `macOS ${(await run('sw_vers', ['-productVersion'])).stdout.trim()}` : process.platform} ${process.arch}, Node.js ${process.versions.node}, ${bash.match(/version (\S+)/)?.[1]} bash, file names ${anyCase ? 'ignore' : 'keep'} capitals`;
});
check('install', 'First install with the public command, folder with a space and an accent', [], async () => {
  const how = await setup('npx', ['--yes', '@dodd-zone/dodd@latest', 'setup', '--yes', '--packs', 'none', '--no-start', ...(FROM ? ['--from', FROM] : [])]);
  const receipt = JSON.parse(fs.readFileSync(path.join(CORE, '.dodd-release-receipt.json'), 'utf8'));
  assert.equal(`${receipt.platform}-${receipt.arch}`.replace(/^(\w+-\w+)-\w+$/, '$1'), `${process.platform}-${process.arch}`);
  assert.ok(fs.existsSync(path.join(WS, 'dodd.config.yaml')), 'no workspace');
  assert.ok(fs.readFileSync(path.join(HOME, '.dodd', 'installs.json'), 'utf8').includes('dodd'), 'the install is not in installs.json');
  return `Dodd ${versionOf(ORG)}, ${how}`;
});
check('command', 'The short command: npm install -g', ['install'], async () => {
  await run('npm', ['install', '-g', '@dodd-zone/dodd']);
  return `dodd ${(await dodd(['--version'])).stdout.trim()}`;
});
check('doctor', 'dodd doctor, then the full one', ['command'], async () => {
  const quick = await dodd(['doctor']);
  const full = await run('node', [path.join(CORE, 'ops/scripts/doctor.mjs'), '--ws', WS]);
  for (const r of [quick, full]) assert.doesNotMatch(r.stdout, /^\s*FAIL\b/m);
  const warn = [...new Set(full.stdout.split('\n').filter((l) => /^\s*WARN\b/.test(l)).map((l) => l.trim().slice(0, 160)))];
  return warn.length ? `no FAIL; ${warn.join(' | ')}` : 'no FAIL, no WARN';
});

// ---------------------------------------------------------------- running
check('start', "Start through start.sh with Apple's bash, status, a second start", ['command'], async () => {
  await run('/bin/bash', ['./start.sh', '--background'], { cwd: WS });
  const s = await until('a healthy status', async () => { const x = await status(); return x.healthy && x; });
  const again = await dodd(['start', '--background']);
  assert.match(again.text, /already/i, `the second start did not say that Dodd runs: ${tail(again.text)}`);
  return s.components.map((c) => `${c.name} ${c.state}`).join(', ');
});
check('open', 'dodd open calls the right program', ['start'], async () => {
  await dodd(['open', '--path', '/tasks']);
  const opened = await until('the address', () => fs.existsSync(OPENED) && fs.readFileSync(OPENED, 'utf8').trim());
  assert.match(opened, /http:\/\/(localhost|127\.0\.0\.1):38472\/tasks/);
  return opened;
});
check('logs', 'dodd logs shows each part', ['start'], async () => {
  for (const part of [[], ['--component', 'dashboard'], ['--component', 'mcp'], ['--component', 'scheduler']]) await dodd(['logs', '--lines', '20', ...part]);
});
check('capitals', 'The folder typed with other capitals is the same install', ['start'], async () => {
  if (!fs.existsSync(WS.toUpperCase())) return 'this disk keeps capitals apart: nothing to check';
  const other = path.join(HOME, 'DODD', 'Dodd');
  for (const s of [await status({ cwd: other }), JSON.parse((await dodd(['status', '--json', '--ws', other], { codes: [0, 3] })).stdout)]) assert.ok(s.running, `not found: ${s.note ?? s.state}`);
  const again = await dodd(['start', '--background'], { cwd: other });
  assert.match(again.text, /already/i, `a second dashboard may have started: ${tail(again.text)}`);
});

// ---------------------------------------------------------------- the dashboard in browsers
const browsers = {};
async function browser(kind) {
  const playwright = createRequire(path.join(process.env.FLOW_PLAYWRIGHT ?? OUT, 'package.json'))('playwright-core');
  return browsers[kind] ??= await playwright[kind].launch();
}
async function inBrowser(kind) {
  const context = await (await browser(kind)).newContext({ viewport: { width: 1360, height: 900 }, locale: 'en-GB' });
  const page = await context.newPage(), errors = [];
  page.on('pageerror', (e) => { if (e.message !== 'Load failed') errors.push(`${page.url()}: ${e.message}`); }); // WebKit's words for a request that ended with its page
  // Not faults: WebKit's remark on every report-only policy, and what it says of a page read ahead when this test already goes on.
  const remark = /delivered in report-only mode, but does not specify a 'report-to'|^(Failed to fetch RSC payload .* )?TypeError: Load failed$/;
  page.on('console', (m) => { if (m.type() === 'error' && !remark.test(m.text())) errors.push(`${page.url()}: ${m.text()}`); });
  page.on('response', (r) => { if (r.status() >= 500) errors.push(`${r.status()} ${r.url()}`); });
  const at = `http://localhost:${PORT}`;

  // Every page that the menu and the pages behind it lead to.
  const seen = new Set(['/']), todo = ['/'], variants = {};
  let opened = 0;
  while (todo.length) {
    assert.ok(opened < 150, `${todo.length} pages were not opened: ${todo.slice(0, 10).join(', ')}`);
    const route = todo.shift();
    opened += 1;
    log(`${kind}: ${route}`);
    const open = () => page.goto(at + route, { waitUntil: 'load' });
    // The page before may still be setting its own address when this test, faster than a person, goes on.
    const res = await open().catch((e) => { if (!/interrupted by another navigation/.test(e.message)) throw e; return sleep(1000).then(open); });
    assert.ok(res.status() < 400, `${route} answered ${res.status()}`);
    await page.locator('h1').first().waitFor({ timeout: 20_000 });
    await sleep(300); // for links that come a little later
    assert.doesNotMatch(await page.locator('body').innerText(), /Application error|Internal Server Error|Unhandled Runtime Error/i, route);
    if (['/', '/system'].includes(route)) await page.screenshot({ path: path.join(OUT, 'pictures', `${kind}${route.replaceAll('/', '-')}.png`) });
    for (const href of await page.locator('a[href^="/"]').evaluateAll((all) => all.map((a) => a.getAttribute('href').split('#')[0]))) {
      if (seen.has(href) || href.startsWith('/api/')) continue;
      seen.add(href);
      const page = href.split('?')[0]; // of one page's filters, four are enough
      if ((variants[page] = (variants[page] ?? 0) + 1) <= 4) todo.push(href);
    }
  }

  for (const route of ['/review', '/projects', '/tasks', '/library', '/sessions', '/system']) assert.ok(seen.has(route), `no link leads to ${route}`);

  // The menu, clicked as a person does: the page changes without loading anew. A click before the page is ready loads it: once more then.
  const click = async () => {
    await page.goto(at, { waitUntil: 'load' });
    await page.evaluate(() => { window.stayed = true; });
    await page.locator('a[href="/projects"]:visible').first().click();
    await page.waitForURL(`${at}/projects`, { timeout: 20_000 });
    await page.locator('h1').first().waitFor({ timeout: 20_000 });
    return page.evaluate(() => window.stayed === true);
  };
  assert.ok(await click() || await click(), 'the click loaded the whole page, twice');

  // A task, made with the keyboard as on this system, is a file; what changes in the file shows by itself.
  const title = `Flow task ${kind}`, tasks = path.join(WS, 'content', 'tasks');
  await page.goto(`${at}/tasks`, { waitUntil: 'load' });
  await page.getByRole('button', { name: 'Create task' }).first().click(); // an empty list has a second one
  const dialog = page.getByRole('dialog', { name: 'Create task' });
  await dialog.getByRole('textbox', { name: 'Title' }).fill(title);
  await dialog.getByRole('textbox', { name: 'Notes' }).fill('Zażółć gęślą jaźń');
  await dialog.getByRole('textbox', { name: 'Notes' }).press(MAC ? 'Meta+Enter' : 'Control+Enter');
  const file = await until('the task in its file', () => fileWith(tasks, title));
  assert.ok(fs.readFileSync(file, 'utf8').includes('Zażółć gęślą jaźń'), 'the notes are not in the file as typed');
  await dialog.waitFor({ state: 'hidden' });
  await sleep(2000); // the page still reads the new task; leaving now would cut that off
  await page.goto(`${at}/tasks?view=list`, { waitUntil: 'load' });
  const shows = (text) => page.getByText(text, { exact: true }).first().waitFor({ timeout: 20_000 });
  await shows(title);
  await page.screenshot({ path: path.join(OUT, 'pictures', `${kind}-tasks.png`) });
  await sleep(3000); // the page hears of changes once its event stream is open
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replaceAll(title, `${title} changed`));
  await shows(`${title} changed`);
  const second = path.join(path.dirname(file), path.basename(file).replace(/T-\d+/, 'T-0900'));
  fs.writeFileSync(second, fs.readFileSync(file, 'utf8').replace(/^id: .*$/m, 'id: T-0900').replace(/^key: .*\n/m, '').replaceAll(`${title} changed`, `${title} new file`));
  await shows(`${title} new file`);
  fs.rmSync(second);
  await page.getByText(`${title} new file`, { exact: true }).first().waitFor({ state: 'detached', timeout: 20_000 });
  await context.close();
  assert.deepEqual(errors, [], `errors in the browser:\n${[...new Set(errors)].slice(0, 10).join('\n')}`);
  return `${opened} pages (${seen.size - opened} more filters of the same pages were not opened), a task made, changed, added and deleted`;
}
check('chromium', 'Dashboard in Chromium: every page, a task, changes in files', ['start'], () => inBrowser('chromium'));
check('webkit', "Dashboard in Safari's engine: the same", ['start'], () => inBrowser('webkit'));

// ---------------------------------------------------------------- agents
const SESSION = '0f0e0d0c-1111-4222-8333-444455556666';
check('mcp', 'MCP tools write tasks, notes and session logs', ['start'], async () => {
  await mcp('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'install-flow', version: '1' } });
  const { tools } = await mcp('tools/list');
  const task = await tool('task_create', { title: 'Flow task from an agent' });
  assert.equal((await tool('task_get', { id: task.id })).title, 'Flow task from an agent');
  await tool('inbox_capture', { text: 'Flow note from an agent' });
  await tool('session_log_write', { session_id: SESSION, kind: 'summary', content: '# Flow session\n\n## What changed\n\n- Tried Dodd on this machine.\n' });
  await tool('dodd_brief', {});
  for (const [dir, text] of [['tasks', 'Flow task from an agent'], ['inbox', 'Flow note from an agent'], ['missions', 'Tried Dodd on this machine.']]) assert.ok(fileWith(path.join(WS, 'content', dir), text), `"${text}" is in no file of ${dir}`);
  return `${tools.length} tools`;
});
check('logwrite', 'dodd log write, without the MCP server', ['command'], async () => {
  if (!FROM && !fs.existsSync(path.join(CORE, 'ops', 'scripts', 'log-write.mjs'))) return 'this version has no such command yet';
  const file = path.join(OUT, 'summary.md');
  fs.writeFileSync(file, '# Flow by hand\n\n## What changed\n\n- Written from the command line.\n');
  await dodd(['log', 'write', '--file', file, '--session', '0f0e0d0c-1111-4222-8333-444455557777']);
  assert.ok(fileWith(path.join(WS, 'content', 'missions'), 'Written from the command line.'), 'the log is in no file');
});
check('claude', 'Claude Code: connect, its own check of the connection, hooks, status line', ['start'], async () => {
  await run('npm', ['install', '-g', '@anthropic-ai/claude-code']);
  await run('claude', ['--version']);
  fs.mkdirSync(path.join(HOME, '.claude'), { recursive: true });
  await dodd(['sync', 'claude-code', '--yes']);
  assert.match((await run('claude', ['mcp', 'list'], { cwd: WS })).text, /dodd:.*✔ Connected/);
  await dodd(['sync', 'claude-code', '--attach', '--yes']);
  await dodd(['sync', 'claude-code', '--check', '--json']);
  // The hooks as Claude Code runs them: the command line through /bin/sh, the event as JSON on stdin.
  const root = path.join(CORE, 'plugins', 'dodd');
  const { hooks } = JSON.parse(fs.readFileSync(path.join(root, 'hooks', 'hooks.json'), 'utf8'));
  let ran = 0, proofs = 0;
  // A hook that cannot load ends with 0 and says nothing (run-hook.mjs), so look at what the hooks do.
  const presence = path.join(WS, '.dodd', 'presence', `${SESSION}.json`);
  fs.rmSync(presence, { force: true });
  for (const [event, groups] of Object.entries(hooks)) for (const { command } of groups.flatMap((g) => g.hooks)) {
    const input = JSON.stringify({ session_id: SESSION, hook_event_name: event, cwd: WS, transcript_path: path.join(OUT, 'none.jsonl'), source: 'startup', trigger: 'auto', prompt: 'Look at the tasks', tool_name: command.includes('--guards-only') ? 'Write' : 'Bash', tool_input: command.includes('--guards-only') ? { file_path: path.join(WS, 'content', 'x.md'), content: 'x' } : { command: 'echo x > .dodd/lessons/activations.json' } });
    const r = await run('/bin/sh', ['-c', command], { cwd: WS, input, more: { CLAUDE_PLUGIN_ROOT: root, CLAUDE_PROJECT_DIR: WS, DODD_HOME: WS } });
    assert.doesNotMatch(r.stderr, /Error|not found/, `${event}: ${tail(r.stderr)}`);
    if (command.endsWith('lessons-hook.mjs" session-start')) { proofs += 1; assert.ok(fs.existsSync(presence), 'the session was not recorded'); }
    if (command.endsWith('lessons-hook.mjs" tool')) { proofs += 1; assert.match(r.stdout, /"permissionDecision":"deny"/, 'the guard let a forbidden command through'); }
    if (command.endsWith('checkpoint-hook.mjs" precompact')) { proofs += 1; assert.match(r.stdout, /summarizing/, 'the compaction hook said nothing'); }
    ran += 1;
  }
  assert.ok(proofs >= 3, `only ${proofs} hooks were looked at closely: their names have changed`);
  const { statusLine } = JSON.parse(fs.readFileSync(path.join(HOME, '.claude', 'settings.json'), 'utf8'));
  const line = await run('/bin/sh', ['-c', statusLine.command], { cwd: WS, input: JSON.stringify({ session_id: SESSION, cwd: WS, model: { display_name: 'Test' }, workspace: { current_dir: WS } }) });
  assert.match(line.stdout, /Test/, 'the status line does not show the model');
  return `${ran} hooks`;
});
check('codex', 'Codex: connect, its own list, disconnect', ['start'], async () => {
  await run('npm', ['install', '-g', '@openai/codex']);
  await run('codex', ['--version']);
  fs.mkdirSync(path.join(HOME, '.codex'), { recursive: true });
  await dodd(['sync', 'codex']);
  assert.match((await run('codex', ['mcp', 'list'], { cwd: WS })).text, /^dodd\s.*enabled/m);
  await dodd(['sync', 'codex', '--check', '--json']);
  const { hooks } = JSON.parse(fs.readFileSync(path.join(HOME, '.codex', 'hooks.json'), 'utf8'));
  const start = JSON.stringify(hooks).match(/"command":"((?:[^"\\]|\\.)*codex-hook\.mjs(?:[^"\\]|\\.)*session-start(?:[^"\\]|\\.)*)"/)?.[1];
  assert.ok(start, 'no session-start hook for Codex');
  const said = await run('/bin/sh', ['-c', JSON.parse(`"${start}"`)], { cwd: WS, input: JSON.stringify({ session_id: SESSION, cwd: WS, hook_event_name: 'SessionStart', source: 'startup' }) });
  assert.match(said.stdout, /additionalContext/, 'the session-start hook said nothing');
  await dodd(['sync', 'codex', '--attach']);
  await dodd(['sync', 'codex', '--only', 'attach', '--detach']);
});
check('antigravity', 'Antigravity: the files it reads (the program itself needs a login)', ['start'], async () => {
  fs.mkdirSync(path.join(HOME, '.gemini'), { recursive: true });
  await dodd(['sync', 'antigravity']);
  assert.ok(fs.existsSync(path.join(HOME, '.gemini', 'config', 'plugins', 'dodd')), 'no plugin folder');
  await dodd(['sync', 'antigravity', '--check', '--json']);
});

// ---------------------------------------------------------------- jobs, crashes
check('jobs', 'Jobs by hand', ['start'], async () => {
  const jobs = ['maintenance-review', 'lessons-intake', 'proposals-intake', 'release-check'];
  let limit = '';
  for (const job of jobs) {
    const answer = await trigger(job);
    // release-check asks GitHub without a login, and the machine's address may have used up its free calls.
    if (job === 'release-check' && answer.result?.status === 'failed' && /rate limit/i.test(fs.readFileSync(answer.result.logPath, 'utf8'))) limit = " (release-check: only that it says GitHub's limit was reached)";
    else completed(job, answer);
  }
  return jobs.join(', ') + limit;
});
check('ontime', 'A job of the user runs at its time', ['start'], async () => {
  const dir = path.join(ORG, 'my jobs', 'modules', 'my'), done = path.join(OUT, 'job-ran.txt');
  fs.mkdirSync(path.join(dir, 'jobs', 'hello'), { recursive: true });
  const at = new Date(Date.now() + 150_000);
  fs.writeFileSync(path.join(dir, 'dodd.module.yaml'), 'name: my\ndescription: A test.\n');
  fs.writeFileSync(path.join(dir, 'jobs', 'hello', 'run.mjs'), `import fs from 'node:fs';\nfs.writeFileSync(${JSON.stringify(done)}, new Date().toISOString());\n`);
  fs.writeFileSync(path.join(dir, 'jobs', 'hello', 'config.yaml'), `name: hello\ndescription: A test.\ntype: cache-writer\ndisplay: { name: "Hello", label: "HE", color: "#a3e635" }\nfrequency: daily\ntime: "${at.toISOString().slice(11, 16)}"\ntimezone: UTC\nrunner: node\nmodel: none\nexec:\n  command: node\n  args: ["run.mjs"]\n  base: job\noutputs: [.dodd/cache/hello.json]\ntimeoutMin: 5\nenabled: true\nmanagedBy: jobs\n`);
  setConfig(WS, (y) => y.replace(/^moduleRoots: \[\]$/m, 'moduleRoots:\n  - "../my jobs/modules"'));
  await dodd(['stop']);
  await dodd(['start', '--background']);
  const ran = await until('the job', () => fs.existsSync(done) && fs.readFileSync(done, 'utf8'), 240_000);
  const late = (Date.parse(ran) - Date.parse(`${at.toISOString().slice(0, 16)}:00Z`)) / 1000;
  assert.ok(late >= 0 && late < 120, `it ran ${late} s after its time`);
  return `planned ${at.toISOString().slice(11, 16)}, ran ${ran.slice(11, 19)}`;
});
check('crash', 'A crashed dashboard comes back by itself', ['start'], async () => {
  const { pid } = (await until('a healthy status', async () => { const s = await status(); return s.healthy && s; })).components.find((c) => c.name === 'dashboard');
  process.kill(pid, 'SIGKILL');
  const back = await until('a new dashboard', async () => { const s = await status(), c = s.components.find((x) => x.name === 'dashboard'); return s.healthy && c.pid !== pid && c; }, 120_000);
  return `pid ${pid}, then ${back.pid}`;
});
check('poweroff', 'Everything killed at once, as when the power goes: the next start works', ['start'], async () => {
  const all = await ours(ORG, (await status()).components.map((c) => c.pid).filter(Boolean));
  for (const { pid } of all) try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ }
  await until('a free port', async () => !(await portOpen(PORT)));
  assert.equal((await dodd(['status'], { codes: [3] })).code, 3);
  await dodd(['start', '--background']);
  await until('a healthy status', async () => (await status()).healthy);
  return `${all.length} processes killed`;
});
check('stop', 'dodd stop ends everything', ['start'], async () => {
  await dodd(['stop']);
  assert.equal((await dodd(['status'], { codes: null })).code, 3);
  for (const port of [PORT, PORT + 2]) assert.ok(!(await portOpen(port)), `port ${port} is still in use`);
  const left = await until('no process left', async () => { const l = await ours(ORG); if (l.length) throw new Error(l.map((r) => r.command.slice(0, 160)).join('\n')); return 'nothing left'; }, 20_000);
  state.stopped = true;
  return left;
});

// ---------------------------------------------------------------- packs
const git = (cwd, ...args) => run('git', ['-c', 'user.name=Flow', '-c', 'user.email=flow@example.com', ...args], { cwd });
check('packs', 'The four packs that support this system: install', ['stop'], async () => {
  await run('npm', ['install', '-g', 'pnpm@10.33.2']); // docs/setup.md: a pack with npm packages needs it
  const failed = [];
  for (const id of ['github', 'worktree-monitoring', 'agent-integration', 'workspace-automation']) try { await dodd(['packs', 'install', id, '--yes'], { timeoutMs: 600_000 }); } catch (e) { failed.push(`${id}: ${e.message}`); }
  assert.deepEqual(failed, []);
  await dodd(['packs', 'check']);
});
check('widget', 'The Windows widget is refused in words', ['stop'], async () => {
  if (process.platform === 'win32') return 'this is Windows';
  const r = await dodd(['packs', 'install', 'widget', '--yes'], { codes: null });
  assert.notEqual(r.code, 0, 'it was installed');
  assert.match(r.text, /only on Windows/i);
});
check('packsrun', 'Each pack does its work once', ['packs'], async () => {
  // A project with its own remote, and the workspace under Git, as the packs want them.
  const remote = path.join(OUT, 'remote.git'), repo = path.join(HOME, 'my project');
  await run('git', ['init', '-q', '--bare', '-b', 'main', remote]);
  await run('git', ['init', '-q', '-b', 'main', repo]);
  fs.writeFileSync(path.join(repo, 'README.md'), '# Project\n');
  await git(repo, 'add', '-A'); await git(repo, 'commit', '-qm', 'first');
  await git(repo, 'remote', 'add', 'origin', remote); await git(repo, 'push', '-q', '-u', 'origin', 'main');
  if (!fs.existsSync(path.join(WS, '.git'))) await run('git', ['init', '-q', '-b', 'main', WS]);
  await git(WS, 'config', 'user.name', 'Flow'); await git(WS, 'config', 'user.email', 'flow@example.com');
  await git(WS, 'add', 'dodd.config.yaml'); await git(WS, 'commit', '-qm', 'workspace');
  fs.mkdirSync(path.join(WS, 'profiles'), { recursive: true });
  fs.writeFileSync(path.join(WS, 'profiles', '_defaults.yaml'), `wtRoot: ${JSON.stringify(path.join(HOME, 'work trees'))}\n`);
  fs.writeFileSync(path.join(WS, 'profiles', 'FLOW.yaml'), `project: FLOW\nrepos:\n  - name: my-project\n    base: ${JSON.stringify(repo)}\n    remote: example/my-project\n`);
  const old = new Date(Date.now() - 3_600_000); // content-commit leaves what changed in the last ten minutes
  for (const f of [...files(path.join(WS, 'content')), ...files(path.join(WS, 'profiles'))]) fs.utimesSync(f, old, old);
  const failed = [], jobs = [];
  const step = async (name, body) => { try { await body(); } catch (e) { failed.push(`${name}: ${e.message}`); } };
  await dodd(['start', '--background']);
  await until('a healthy status', async () => (await status()).healthy);
  await step('dodd wt', async () => { await dodd(['wt', 'help']); await dodd(['wt', 'profiles']); await dodd(['wt', 'create', 'my-project', 'try-it']); assert.match((await dodd(['wt', 'list'])).stdout, /try-it/); assert.ok(fs.existsSync(path.join(HOME, 'work trees', 'my-project', 'try-it', 'README.md')), 'no worktree'); });
  await step('pack jobs', async () => {
    const all = (await (await fetch(`http://127.0.0.1:${PORT}/api/jobs`)).json());
    const names = (Array.isArray(all) ? all : all.jobs).map((j) => j.id);
    for (const job of ['worktree-scan', 'remote-heads', 'worktree-health', 'content-commit', 'upstream-watch', 'task-pr-drift']) {
      if (!names.includes(job)) { failed.push(`job ${job} is not listed`); continue; }
      // upstream-watch has no watchlist here and must say so; the others must complete.
      await step(`job ${job}`, async () => { 
        const r = await trigger(job);
        if (job !== 'upstream-watch') { completed(job, r); jobs.push(job === 'task-pr-drift' ? 'task-pr-drift (with no pull request to look at)' : job); return; }
        assert.equal(r.result?.status, 'failed');
        assert.match(fs.readFileSync(r.result.logPath, 'utf8'), /watchlist not found/);
        jobs.push('upstream-watch (only that it asks for its watchlist)');
      });
    }
  });
  await step('content-commit', async () => assert.match((await git(WS, 'log', '--format=%B')).stdout, /commit-content/, 'no commit'));
  await step('agent-integration', async () => { await dodd(['sync', 'claude-code', '--check'], { codes: [0, 1] }); });
  await step('pages', async () => { for (const p of ['/system', '/inbound', '/packs/worktree-monitoring/worktrees', '/']) { const res = await fetch(`http://localhost:${PORT}${p}`); assert.ok(res.status < 400, `${p} answered ${res.status}`); } });
  await dodd(['doctor']);
  assert.deepEqual(failed, []);
  return `jobs: ${jobs.join(', ')}`;
});

// ---------------------------------------------------------------- a second install: downloaded files, update, back
/** Types one command into a shell in a real terminal, answers each question with Enter, then closes the window. */
const TYPED = String.raw`
set timeout 900
set n 0
spawn -noecho {*}[lrange $argv 1 end]
after 1000
send -- "[lindex $argv 0]; echo setup-ended:\$?\r"
expect {
  -re {Ok to proceed\? \(y\)|\[Y/n\]|\[y/N\]|Your name \(for dodd\.config\.yaml\)|empty for none\)} { incr n; after 500; send "\r"; exp_continue }
  -re {setup-ended:([0-9]+)} { set code $expect_out(1,string) }
  timeout { puts "\nno end in 900 s"; exit 98 }
  eof { puts "\nthe terminal closed by itself"; exit 97 }
}
puts "\nanswers: $n"
close
exit $code
`;
check('terminal', 'Setup as a new user does it: questions in a terminal, the dashboard opens, the window is closed', ['command'], async () => {
  if (fs.existsSync(WS)) await dodd(['stop'], { codes: null });
  const home = path.join(OUT, 'new user'), org = path.join(home, 'dodd'), ws = path.join(org, 'dodd'), script = path.join(OUT, 'typed.exp');
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true }); // as Claude Code leaves it: setup asks to connect it
  fs.writeFileSync(script, TYPED);
  const before = fs.existsSync(OPENED) ? fs.readFileSync(OPENED, 'utf8').length : 0;
  const shell = MAC ? ['/bin/zsh', '-f', '-i'] : ['/bin/bash', '--norc', '-i'], more = { HOME: home, TERM: 'xterm-256color' };
  const how = await setup('expect', [script, `npx @dodd-zone/dodd@latest setup${FROM ? ` --from '${FROM}'` : ''}`, ...shell], { cwd: home, timeoutMs: 1_000_000, more });
  const answers = Number([...fs.readFileSync(path.join(LOGS, 'terminal.txt'), 'utf8').matchAll(/answers: (\d+)/g)].at(-1)?.[1]); // of the last try
  assert.ok(answers >= 4, `only ${answers} questions were seen`);
  assert.match(fs.readFileSync(OPENED, 'utf8').slice(before), /localhost:38472/, 'the browser was not opened');
  await sleep(5000); // what closing the window ends is gone by now
  const s = JSON.parse((await dodd(['status', '--json'], { cwd: ws, codes: [0, 3], more })).stdout);
  assert.ok(s.healthy, 'the dashboard ended with the terminal window');
  assert.ok((await fetch(`http://localhost:${PORT}/`)).ok, 'the first page does not answer');
  assert.ok(files(path.join(home, '.claude')).concat(path.join(home, '.claude.json')).some((f) => fs.existsSync(f) && fs.readFileSync(f, 'utf8').includes('38474')), 'Claude Code was not connected');
  await dodd(['stop'], { cwd: ws, more });
  await until('the end of its processes', async () => !(await ours(home + path.sep)).length, 20_000);
  return `${answers} questions, ${how}`;
});
check('downloaded', 'Install from files a browser downloaded (with Apple’s mark), beside the first one', ['command'], async () => {
  const version = versionOf(ORG), org = path.join(HOME, 'second org'), ws = path.join(org, 'dodd'), dir = path.join(OUT, 'Downloads');
  fs.mkdirSync(dir);
  if (FROM) fs.cpSync(FROM, dir, { recursive: true });
  else for (const name of [`dodd-core-${version}-${process.platform}-${process.arch}.tar.gz`, `dodd-core-${version}-${process.platform}-${process.arch}.dodd-release.json`, 'SHA256SUMS']) await run('curl', ['-fsSL', '-o', path.join(dir, name), `https://github.com/${REPO}/releases/download/v${version}/${name}`]);
  if (MAC) for (const f of fs.readdirSync(dir)) await run('xattr', ['-w', 'com.apple.quarantine', '0083;00000000;Safari;', path.join(dir, f)]);
  await run('dodd', ['--org', org, 'setup', '--yes', '--from', dir, '--packs', 'none', '--no-start']);
  await dodd(['start', '--background', '--port', '38672'], { cwd: ws });
  await until('a healthy status', async () => JSON.parse((await dodd(['status', '--json', '--port', '38672'], { cwd: ws, codes: [0, 3] })).stdout).healthy);
  await dodd(['stop', '--port', '38672'], { cwd: ws });
});
check('update', 'Update from the release before, back, and forward again', ['command'], async () => {
  const target = versionOf(ORG), asset = `-${process.platform}-${process.arch}.tar.gz`;
  const older = (await api('releases?per_page=30')).filter((r) => !r.draft && !r.prerelease && r.assets.some((a) => a.name.endsWith(asset))).map((r) => r.tag_name.slice(1)).filter((v) => above(target, v)).sort((a, b) => above(b, a) ? 1 : -1)[0];
  assert.ok(older, `no release before ${target} has a file for this system`);
  const org = path.join(HOME, 'older org'), ws = path.join(org, 'dodd'), port = ['--port', '38572'], at = { cwd: ws, timeoutMs: 600_000 };
  await setup('dodd', ['--org', org, 'setup', '--yes', '--tag', `v${older}`, '--packs', 'none', '--no-start']);
  assert.equal(versionOf(org), older);
  const note = path.join(ws, 'content', 'inbox', 'before the update.md');
  fs.mkdirSync(path.dirname(note), { recursive: true });
  fs.writeFileSync(note, '# Before the update\n');
  const runs = async (version) => { const s = await until(`Dodd ${version}`, async () => { const x = JSON.parse((await dodd(['status', '--json', ...port], { ...at, codes: [0, 3] })).stdout); return x.healthy && x; }, 120_000); assert.equal(versionOf(org), version); assert.ok(fs.existsSync(note), 'the note is gone'); return s; };
  await dodd(['start', '--background', ...port], at);
  await runs(older);
  const more = TOKEN && !FROM ? { more: { GH_TOKEN: TOKEN } } : {}; // several calls each: they would use up the free ones
  await dodd(['update', '--check', ...port, ...(FROM ? ['--from', FROM] : [])], { ...at, ...more });
  await dodd(['update', ...port, ...(FROM ? ['--from', FROM] : [])], { ...at, ...more });
  await runs(target);
  await dodd(['stop', ...port], at);
  await dodd(['rollback', ...port], at);
  assert.equal(versionOf(org), target, 'rollback without --yes changed something');
  await dodd(['rollback', '--yes', ...port], at);
  await dodd(['start', '--background', ...port], at);
  await runs(older);
  await dodd(['update', ...port, ...(FROM ? ['--from', FROM] : [])], { ...at, ...more });
  await runs(target);
  await dodd(['stop', ...port], at);
  return `${older}, ${target}, ${older}, ${target}`;
});
check('remove', 'Remove Dodd by the steps of the README, with Claude Code connected', ['command'], async () => {
  await dodd(['stop'], { codes: null });
  // The others still run only when their check failed.
  for (const [org, port] of [['second org', '38672'], ['older org', '38572']]) if (fs.existsSync(path.join(HOME, org, 'dodd'))) await dodd(['stop', '--port', port], { cwd: path.join(HOME, org, 'dodd'), codes: null });
  keepLogs();
  for (let i = 0; i < 6 && !/nothing to undo/i.test((await dodd(['sync', 'claude-code', '--undo', '--yes'], { codes: null })).text); i++);
  await dodd(['sync', 'claude-code', '--detach', '--yes'], { codes: null });
  const claude = [path.join(HOME, '.claude.json'), path.join(HOME, '.claude', 'settings.json'), path.join(HOME, '.claude', 'CLAUDE.md')].filter((f) => fs.existsSync(f) && /38474|statusline\.mjs|CLAUDE\.attach|DODD_HOME/.test(fs.readFileSync(f, 'utf8')));
  assert.deepEqual(claude, [], 'Claude Code still has Dodd in these files');
  for (const org of [ORG, path.join(HOME, 'second org'), path.join(HOME, 'older org')]) for (const name of ['dodd', 'dodd-core', 'versions', 'packages']) fs.rmSync(path.join(org, name), { recursive: true, force: true });
  fs.rmSync(path.join(HOME, '.dodd'), { recursive: true, force: true });
  await run('npm', ['uninstall', '-g', '@dodd-zone/dodd']);
  const left = await ours(HOME + path.sep);
  assert.deepEqual(left.map((r) => r.command.slice(0, 160)), [], 'processes are left');
});

// ---------------------------------------------------------------- run them
const only = values.only?.split(',').map((s) => s.trim());
const wanted = new Set();
const want = (id) => { const c = CHECKS.find((x) => x.id === id); if (!c) { console.error(`no check "${id}": ${CHECKS.map((x) => x.id).join(', ')}`); process.exit(2); } c.needs.forEach(want); wanted.add(id); };
(only ?? CHECKS.map((c) => c.id)).forEach(want);
for (const { id, title, needs, body } of CHECKS.filter((c) => wanted.has(c.id))) {
  current = id;
  const t0 = Date.now(), missing = needs.filter((n) => results.find((r) => r.id === n)?.result !== 'ok');
  const row = { id, title, result: 'ok', seconds: 0, note: '' };
  if (missing.length) Object.assign(row, { result: 'skipped', note: `needs ${missing.join(', ')}` });
  else try { row.note = (await body()) ?? ''; } catch (e) { Object.assign(row, { result: 'failed', note: e.message }); log(e.stack); }
  row.seconds = Math.round((Date.now() - t0) / 1000);
  results.push(row);
  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 2)); // after each: the machine may stop this program
  console.log(`${row.result.padEnd(8)}${String(row.seconds).padStart(4)} s  ${title}${row.note ? `\n              ${row.note.replaceAll('\n', '\n              ')}` : ''}`);
  if (row.result === 'failed' && process.env.GITHUB_ACTIONS) console.log(`::error title=${title}::${row.note.replaceAll('%', '%25').replaceAll('\n', '%0A')}`);
}
for (const b of Object.values(browsers)) await b.close().catch(() => {});
keepLogs();
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `| Check | Result | Seconds | |\n| --- | --- | --- | --- |\n${results.map((r) => `| ${r.title} | ${r.result} | ${r.seconds} | ${r.note.split('\n')[0].replaceAll('|', '\\|').slice(0, 300)} |`).join('\n')}\n`);
const bad = results.filter((r) => r.result !== 'ok');
console.log(bad.length ? `\n${bad.length} of ${results.length} checks did not pass: ${bad.map((r) => r.id).join(', ')}` : `\nall ${results.length} checks passed`);
process.exit(bad.length ? 1 : 0);
