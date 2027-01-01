#!/usr/bin/env node
// Actual stock CLI, shims, supervisor and copied updater on owned ephemeral ports.
// Fixtures replace preparation/Next and suppress desktop/browser brokers only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dashboardEnvironment, nextDashboardArgs, parseLaunchPort } from './lib/launch-port.mjs';
import { listenerPids, processSnapshot, sameProcess } from './lib/dashboard-ownership.mjs';
import { readJson } from '../../packages/core-lib/src/scheduler-lease.mjs';
import { freePort } from './lib/free-port.mjs';
import { stagingLaunchers } from './lib/staging.mjs';

const CORE = fileURLToPath(new URL('../../', import.meta.url));
const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-stock-port-')));
const core = path.join(tmp, 'fixture core'), entry = path.join(core, 'ops/scripts/dodd.mjs');
const children = [], owners = [];
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 30000) => {
  const end = Date.now() + ms;
  do { if (await fn()) return true; await sleep(100); } while (Date.now() < end);
  return false;
};
const listening = (port) => new Promise(resolve => {
  const s = net.connect(port, '127.0.0.1'); s.once('connect', () => { s.destroy(); resolve(true); }); s.once('error', () => resolve(false));
});
let passed = 0;
function check(name, ok, detail = '') { assert.ok(ok, `${name}: ${detail}`); passed++; console.log(`ok ${name}`); }
const receipt = ws => path.join(ws, '.dodd/run/dashboard-owner.json');
const trace = ws => path.join(ws, '.dodd/fixture-next.json');
const status = ws => path.join(ws, '.dodd/run/status.json');
const broker = ws => path.join(ws, '.dodd/fixture-brokers.jsonl');
function workspace(name) {
  const ws = path.join(tmp, name); fs.mkdirSync(path.join(ws, 'content'), { recursive: true });
  for (const file of ['start.bat', 'open.bat', 'start.sh', 'open.sh']) {
    fs.copyFileSync(path.join(CORE, 'templates/workspace', file), path.join(ws, file));
    if (file.endsWith('.sh')) fs.chmodSync(path.join(ws, file), 0o755);
  }
  return ws;
}
const preload = path.join(core, 'fixture-brokers.mjs');
const windowsCall = path.join(tmp, 'windows-call.mjs');
function launch(command, argv, ws, env = {}, boundary = true) {
  const clean = { ...process.env }; for (const key of ['DODD_HOME', 'JARVIS_HOME', 'DODD_DASHBOARD_PORT', 'PORT', 'DODD_DIST_DIR', 'DODD_NO_BROWSER', 'NODE_OPTIONS']) delete clean[key];
  if (process.platform === 'win32' && boundary && command !== 'powershell.exe') {
    // A real terminal/Explorer is not a Node ancestor. Keep the same boundary
    // here so the updater's existing WMI holder filter sees separate consoles.
    const payload = Buffer.from(JSON.stringify({ command, argv })).toString('base64');
    const quote = s => `'${s.replace(/'/g, "''")}'`;
    const script = `& ${quote(process.execPath)} ${quote(windowsCall)} '${payload}'; exit $LASTEXITCODE`;
    command = 'powershell.exe'; argv = ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')];
  }
  const child = spawn(command, argv, { cwd: ws, windowsHide: true, windowsVerbatimArguments: command === 'cmd.exe', detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'], env: {
    ...clean, DODD_CORE: core, DODD_HOME: ws, DODD_CONSOLE: '1', DODD_SCHEDULER: '0', DODD_SUPERVISOR: '1',
    NODE_OPTIONS: `--import=${pathToFileURL(preload).href}`, ...env,
  } });
  child.workspace = ws; child.output = ''; child.stdout.on('data', d => { child.output += d; }); child.stderr.on('data', d => { child.output += d; });
  children.push(child); return child;
}
const cli = (ws, args, env, boundary = true) => launch(process.execPath, [entry, ...args, '--ws', ws, '--core', core], ws, env, boundary);
const alive = c => c.exitCode === null && c.signalCode === null;
const readable = read => { try { return read(); } catch (error) { return `unread: ${error.code ?? error.message}`; } };
function diagnostic(c) {
  const ws = c?.workspace;
  const rec = ws ? readJson(receipt(ws)) : null, next = ws ? readJson(trace(ws)) : null;
  const events = ws && fs.existsSync(broker(ws)) ? fs.readFileSync(broker(ws), 'utf8').trim().split('\n').filter(Boolean).map(line => { const {kind,port,url}=JSON.parse(line); return {kind,port,url}; }) : [];
  const brokerLog = ws && fs.existsSync(path.join(ws, '.dodd/fixture-broker.log')) ? fs.readFileSync(path.join(ws, '.dodd/fixture-broker.log'), 'utf8') : '';
  // A dashboard that `open` started itself writes here, not into c.output (on Windows it goes through the broker).
  const log = ws && path.join(ws, '.dodd/dashboard.log');
  const dashboardLog = log && fs.existsSync(log) ? readable(() => fs.readFileSync(log, 'utf8').slice(-4000)) : '';
  return JSON.stringify({ output:c?.output, owner:rec ? {pid:rec.owner?.pid,port:rec.port} : null, next, events, brokerLog, dashboardLog });
}
// Why an owner check can say no: whom the record names, whether that process still is the same, and under which launchers the port is held.
// Each part is read for itself: a failure text must not fail, and one unread part keeps the others.
function holders(ws, port) {
  const record = readable(() => readJson(receipt(ws))), rows = readable(processSnapshot), listeners = readable(() => listenerPids(port));
  const up = pid => { const chain = []; for (let row = rows.get?.(pid); row && chain.length < 8; row = rows.get(row.ppid)) chain.push(row.pid); return chain.length ? chain : [pid]; };
  return JSON.stringify({ record, birthNow: rows.get ? rows.get(record?.owner?.pid)?.birth ?? null : rows, listeners: Array.isArray(listeners) ? listeners.map(up) : listeners });
}
async function result(c) { check('command completes within fixture budget', await until(() => !alive(c), 60000), diagnostic(c)); return { status: c.exitCode, output: c.output }; }
async function ready(ws, port, c = null) {
  check('selected port becomes owned and listens', await until(async () => !!readJson(receipt(ws)) && await listening(port)), diagnostic(c));
  const record = readJson(receipt(ws)); owners.push({ ws, port, row: record.owner });
  check('ownership records the selected workspace and port', record.workspace === ws && record.port === port);
  return record;
}
async function stop(ws, port, { ps1 = false } = {}) {
  const file = path.join(core, 'apps/control-plane/stop-running.mjs');
  const c = process.platform === 'win32' && ps1
    ? launch('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file.replace(/mjs$/, 'ps1'), '-Port', String(port), '-Ws', ws], ws)
    : launch(process.execPath, [file, '--port', String(port), '--ws', ws], ws, {}, false);
  return result(c);
}
function shim(ws, file, args = [], env = {}, app = false) {
  const target = path.join(app ? path.join(core, 'apps/control-plane') : ws, file);
  assert.ok(args.every(arg => /^[\w./=?:#-]+$/.test(arg)), 'fixture shim arguments are literal safe tokens');
  return process.platform === 'win32'
    ? launch('cmd.exe', ['/d', '/s', '/c', `""${target}" ${args.join(' ')}"`], ws, env)
    : launch('bash', [target, ...args], ws, env);
}

try {
  // No network activity on the default port: inspect defaults and invalid options only.
  check('default remains 38472 independently of Next PORT', parseLaunchPort([], { PORT: '12345' }).port === 38472);
  check('environment default and explicit override have one precedence', parseLaunchPort([], { DODD_DASHBOARD_PORT: '12345' }).port === 12345 && parseLaunchPort(['--port=23456'], { DODD_DASHBOARD_PORT: '12345' }).port === 23456);
  for (const args of [['--port'], ['--port', '0'], ['--port', '65536'], ['--port', 'x'], ['--port', '1', '--port=2']]) {
    assert.throws(() => parseLaunchPort(args, {}), /invalid-port/); passed++;
  }
  check('Next environment and args use the same explicit port', dashboardEnvironment({}, 12345).PORT === '12345' && nextDashboardArgs(12345).at(-1) === '12345');
  check('non-default output is isolated, explicit output preserved', dashboardEnvironment({}, 12345).DODD_DIST_DIR === '.next-port-12345' && dashboardEnvironment({ DODD_DIST_DIR: '.next-custom' }, 12345).DODD_DIST_DIR === '.next-custom');

  for (const dir of ['ops/scripts', 'packages/core-lib/src', 'templates/workspace']) fs.cpSync(path.join(CORE, dir), path.join(core, dir), { recursive: true });
  for (const file of ['start.bat', 'start.sh', 'open.bat', 'open.sh', 'stop-running.mjs', 'stop-running.ps1']) {
    const dest = path.join(core, 'apps/control-plane', file); fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.copyFileSync(path.join(CORE, 'apps/control-plane', file), dest);
    if (file.endsWith('.sh')) fs.chmodSync(dest, 0o755);
  }
  write(path.join(core, 'package.json'), '{"type":"module","name":"fixture","version":"0.50.1","packageManager":"pnpm@9.15.0"}');
  write(windowsCall, `import {spawnSync} from 'node:child_process';const {command,argv}=JSON.parse(Buffer.from(process.argv[2],'base64'));process.exitCode=spawnSync(command,argv,{stdio:'inherit',windowsHide:true,windowsVerbatimArguments:command==='cmd.exe'}).status??1;`);
  write(path.join(core, 'ops/scripts/ensure-native.mjs'), '');
  write(path.join(core, 'ops/scripts/pack-services.mjs'), `export * from ${JSON.stringify(pathToFileURL(path.join(CORE, 'ops/scripts/pack-services.mjs')).href)};`);
  write(path.join(core, 'ops/scripts/lib/pnpm.mjs'), `import fs from 'node:fs'; import path from 'node:path'; import {spawnSync} from 'node:child_process';
    export const capturePnpm=()=>({status:0,output:'9.15.0'});
    export function runPnpm(args,{cwd,env}) { if(args[0]==='install') return 0; if(args[0]!=='exec'||args[1]!=='next') throw new Error('unexpected direct Next command'); return spawnSync(process.execPath,[path.join(cwd,'node_modules/next/dist/bin/next'),...args.slice(2)],{env,cwd,stdio:'inherit'}).status??1; }`);
  const sup = path.join(core, 'ops/scripts/lib/supervised-start.mjs'); fs.copyFileSync(sup, sup.replace('.mjs', '-actual.mjs'));
  write(sup, `export * from './supervised-start-actual.mjs'; import {startSupervised as actual,mcpServiceFor,productionRoles} from './supervised-start-actual.mjs';
    export function startSupervised(options) { return actual({...options, roles:productionRoles({...options,workspace:options.dashboardEnv.DODD_HOME,services:[],mcp:mcpServiceFor({...options,env:options.dashboardEnv,workspace:options.dashboardEnv.DODD_HOME,echo:null})}),supervisorOptions:{stopGraceMs:1000}}); }`);
  write(path.join(core, 'apps/control-plane/node_modules/next/package.json'), '{"type":"module"}');
  write(path.join(core, 'apps/control-plane/node_modules/next/dist/bin/next'), `import fs from 'node:fs'; import path from 'node:path'; import http from 'node:http';
    import {collectHealth} from ${JSON.stringify(pathToFileURL(path.join(CORE, 'packages/core-lib/src/service-health.mjs')).href)};
    const args=process.argv.slice(2),port=Number(args[args.indexOf('-p')+1]); if(!port||port!==Number(process.env.PORT)||[38472,38473,38474,38475].includes(port)) throw new Error('unsafe or mismatched port');
    fs.mkdirSync(path.join(process.env.DODD_HOME,'.dodd'),{recursive:true}); fs.writeFileSync(path.join(process.env.DODD_HOME,'.dodd/fixture-next.json'),JSON.stringify({pid:process.pid,args,port,envPort:process.env.PORT,dist:process.env.DODD_DIST_DIR}));
    const server=http.createServer(async (req,res)=>{if(req.url==='/update-check')return res.end('<p data-update-check="ok">'); // what an update asks for
      res.setHeader('content-type','application/json');
      const full=req.url==='/api/health'?await collectHealth({workspace:process.env.DODD_HOME,dashboardDir:process.env.DODD_HOME,version:'0.50.1',embedded:null,mcpPort:Number(process.env.DODD_MCP_PORT),mcpEnabled:process.env.DODD_MCP_HTTP!=='0'}):null;
      res.end(JSON.stringify(full??{schema:'dodd.health/1',roles:{web:{pid:process.pid}},path:path.join(process.env.DODD_HOME,'dodd.config.yaml')}));}); server.listen(port,'127.0.0.1'); process.on('SIGTERM',()=>server.close(()=>process.exit(0)));`);
  // Keep real broker argv/port selection, but execute hidden and record browser
  // requests instead of opening a desktop window or a real browser.
  write(preload, `import fs from 'node:fs'; import path from 'node:path'; import cp from 'node:child_process'; import {syncBuiltinESMExports} from 'node:module';
    const record=(value)=>{if(process.env.DODD_HOME){const file=path.join(process.env.DODD_HOME,'.dodd/fixture-brokers.jsonl');fs.mkdirSync(path.dirname(file),{recursive:true});fs.appendFileSync(file,JSON.stringify(value)+'\\n');}};
    const spawn=cp.spawn, spawnSync=cp.spawnSync;
    cp.spawn=(cmd,args,opts)=>{if(cmd==='cmd.exe'&&args[2]==='start'){record({kind:'broker',args,port:opts.env?.DODD_DASHBOARD_PORT}); const ps=args.findIndex(a=>/[\\\\/]powershell\\.exe$/i.test(a)); if(ps>=0){const script=Buffer.from(args[args.indexOf('-EncodedCommand')+1],'base64').toString('utf16le');const payload=/--dashboard-console '([^']+)'/.exec(script);if(!payload)throw new Error('missing console payload');const start=JSON.parse(Buffer.from(payload[1],'base64')); const fd=fs.openSync(path.join(process.env.DODD_HOME,'.dodd/fixture-broker.log'),'a');try{return spawn(process.execPath,start,{...opts,stdio:['ignore',fd,fd],windowsVerbatimArguments:false,windowsHide:true});}finally{fs.closeSync(fd);}} return spawn('cmd.exe',['/d','/c','call','.\\\\start.bat',...args.slice(args.indexOf('.\\\\start.bat')+1).filter(a=>!/^[12]\\^>/.test(a))],{...opts,windowsVerbatimArguments:false,windowsHide:true,env:{...opts.env,DODD_CONSOLE:'1'}});}return spawn(cmd,args,opts);};
    cp.spawnSync=(cmd,args,opts)=>{if(['open','xdg-open','cmd.exe'].includes(cmd)&&args.some(arg=>String(arg).startsWith('http://localhost:'))){record({kind:'browser',url:args.at(-1)});return {status:0,stdout:'',stderr:''};}return spawnSync(cmd,args,opts);};syncBuiltinESMExports();`);
  write(path.join(core, 'ops/scripts/upgrade.mjs'), `import fs from 'node:fs';import path from 'node:path';const args=process.argv.slice(2);if(args.includes('--check'))console.log(JSON.stringify({planId:'fixture-plan',core:{current:'0.50.1',target:'0.51.0'},packs:[]}));else if(args.includes('prepare'))console.log('{"txn":"fixture-txn"}');else if(args.includes('commit'))fs.writeFileSync(path.join(args[args.indexOf('--ws')+1],'.dodd/fixture-upgraded'),'yes');`);

  const a = workspace('workspace A'), b = workspace('workspace B'), pa = await freePort(), pb = await freePort();
  for (const action of ['start', 'open', 'update']) {
    const plan = await result(cli(a, [action, '--plan', '--json'], {}, false));
    check(`${action} default plan stays on 38472 without touching it`, plan.status === 0 && JSON.parse(plan.output).port === 38472, plan.output);
  }
  for (const args of [['--port'], ['--port', '0'], ['--port', '65536'], ['--port', 'x'], ['--port', String(pa), '--port', String(pb)]]) {
    const invalid = await result(cli(a, ['start', ...args, '--plan', '--json'], {}, false));
    check('invalid or duplicate CLI port refuses before startup', invalid.status === 2 && !fs.existsSync(trace(a)), invalid.output);
  }
  {
  const first = cli(a, ['--port', String(pa), 'start']); await ready(a, pa, first);
  check('supervisor and actual Next argv agree on selected port', await until(() => readJson(status(a))?.roles?.web?.state === 'ready') && readJson(status(a)).roles.web.port === pa && readJson(trace(a)).port === pa,
    JSON.stringify({ web: readJson(status(a))?.roles?.web, next: readJson(trace(a)) }));
  {
  const second = shim(b, process.platform === 'win32' ? 'start.bat' : 'start.sh', ['--port', String(pb)], { DODD_SUPERVISOR: '0', DODD_DIST_DIR: '.next-explicit-fixture' }); await ready(b, pb, second);
  check('two workspaces and ports coexist through supervisor and direct fallback', await listening(pa) && await listening(pb) && readJson(trace(a)).dist !== readJson(trace(b)).dist);
  const before = readJson(receipt(a)), otherPort = await freePort();
  let r = await result(cli(a, ['start', '--port', String(otherPort)]));
  check('another port cannot steal a live workspace claim', r.status !== 0 && readJson(receipt(a)).nonce === before.nonce && !await listening(otherPort) && await listening(pa), r.output);
  r = await result(cli(b, ['start', '--port', String(pa)]));
  check('another workspace cannot replace the selected listener', r.status !== 0 && readJson(receipt(a)).nonce === before.nonce && await listening(pa), r.output);

  for (const [ws, port] of [[a, pa], [b, pb]]) {
    r = await result(cli(ws, ['open', '--port', String(port), '--path', '/library/lessons?tab=pending']));
    const lines = fs.existsSync(broker(ws)) ? fs.readFileSync(broker(ws), 'utf8') : '';
    check('open selects the owned port and requested page', r.status === 0 && (lines.includes(`http://localhost:${port}/library/lessons?tab=pending`) || r.output.includes(`http://localhost:${port}/library/lessons?tab=pending`)), r.output);
  }
  r = await result(shim(b, process.platform === 'win32' ? 'open.bat' : 'open.sh', ['--port', String(pb)], { DODD_NO_BROWSER: '1' }, true));
  check('legacy application opener delegates selected port', r.status === 0 && r.output.includes(`http://localhost:${pb}`), r.output);
  const oldPid = readJson(trace(a)).pid;
  const restart = cli(a, ['start', '--restart', '--port', String(pa)]); await until(() => readJson(trace(a))?.pid !== oldPid);
  await ready(a, pa, restart);
  check('graceful restart preserves selected port and other workspace', readJson(trace(a)).pid !== oldPid && await listening(pb));
  const token = path.join(a, '.dodd/run/control-token'); fs.rmSync(token);
  const fallbackPid = readJson(trace(a)).pid;
  const fallback = cli(a, ['start', '--restart', '--port', String(pa)]); await until(() => readJson(trace(a))?.pid !== fallbackPid);
  await ready(a, pa, fallback);
  check('unreachable-control restart uses ownership fallback on selected port', readJson(trace(a)).pid !== fallbackPid && await listening(pb));

  const preflightPid = readJson(trace(a)).pid;
  const preflightReceipt = fs.readFileSync(receipt(a), 'utf8');
  r = await result(cli(a, ['update', '--port', String(otherPort), '--expected-plan', 'fixture-plan']));
  check('wrong-port update refuses before upgrade and preserves the live owner', r.status !== 0 &&
    !fs.existsSync(path.join(a, '.dodd/fixture-upgraded')) && await listening(pa) && !await listening(otherPort) &&
    fs.readFileSync(receipt(a), 'utf8') === preflightReceipt && readJson(trace(a)).pid === preflightPid, r.output);
  r = await result(cli(a, ['update', '--port', String(pa), '--expected-plan', 'wrong-plan']));
  check('upgrade plan mismatch still refuses before shutdown or restart', r.status !== 0 && readJson(trace(a)).pid === preflightPid && await listening(pa) && !fs.existsSync(path.join(a, '.dodd/fixture-upgraded')), r.output);
  if (process.platform === 'win32') {
    r = await result(cli(a, ['update', '--port', String(pa), '--expected-plan', 'fixture-plan']));
    check('existing WMI preflight blocks another workspace holding the shared core', r.status === 3 && readJson(path.join(a, '.dodd/updates/status.json')).state === 'blocked' && readJson(trace(a)).pid === preflightPid && await listening(pb), r.output);
  }
  r = await stop(b, pb);
  check('direct workspace stops before shared-core update', r.status === 0 && !await listening(pb), r.output);
  await until(() => !alive(second));
  r = await result(cli(a, ['update', '--port', String(otherPort), '--expected-plan', 'fixture-plan']));
  check('wrong-port update refuses without another workspace blocker', r.status !== 0 &&
    !fs.existsSync(path.join(a, '.dodd/fixture-upgraded')) && await listening(pa) && !await listening(otherPort) &&
    fs.readFileSync(receipt(a), 'utf8') === preflightReceipt && readJson(trace(a)).pid === preflightPid, r.output);
  const updatePid = readJson(trace(a)).pid;
  r = await result(cli(a, ['update', '--port', String(pa), '--expected-plan', 'fixture-plan'])); await ready(a, pa);
  const updateState = readJson(path.join(a, '.dodd/updates/status.json'));
  check('update restarts the same port through actual stock shim', r.status === 0 && readJson(trace(a)).pid !== updatePid && updateState.port === pa && !await listening(pb), JSON.stringify({code:r.status,oldPid:updatePid,next:readJson(trace(a)),state:updateState.state,error:updateState.error}));
  if (process.platform === 'win32') {
    // The restart's output goes to the update's restart log: cmd's redirection, escaped so the START broker passes it on.
    const restarts = fs.readFileSync(broker(a), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((e) => e.kind === 'broker' && e.args?.includes('.\\start.bat'));
    check('the update restart redirects its output to the restart log', restarts.some((e) => e.args.some((x) => /^1\^>\^>"\.dodd\\updates\\.*-restart-\d+\.log"$/.test(x)) && e.args.includes('2^>^&1')), JSON.stringify(restarts.at(-1)?.args));
  }

  r = await stop(a, pa, { ps1: true }); check('selected supervisor stops gracefully', r.status === 0 && !await listening(pa), r.output);
  const coldChild = cli(a, ['open', '--port', String(pa)]); await ready(a, pa, coldChild);
  const cold = await result(coldChild);
  const opened = cold.status === 0 && await listening(pa) && !await listening(pb);
  check('cold open starts at the selected port', opened, opened ? '' : `${cold.output}\n${diagnostic(coldChild)}\n${holders(a, pa)}`);
  r = await stop(a, pa); check('cold-open owner remains stoppable', r.status === 0, r.output);
  const legacy = shim(b, process.platform === 'win32' ? 'start.bat' : 'start.sh', [], { DODD_DASHBOARD_PORT: String(pb), DODD_SUPERVISOR: '0' }, true); await ready(b, pb, legacy);
  check('legacy application start honors the environment-selected port', readJson(trace(b)).port === pb);
  const restartOnlyPid = readJson(trace(b)).pid, standalone = path.join(tmp, 'standalone-update.mjs');
  fs.copyFileSync(path.join(core, 'ops/scripts/update.mjs'), standalone);
  r = await result(launch(process.execPath, [standalone, '--ws', b, '--core', core, '--port', String(pb), '--restart-only'], b)); await ready(b, pb);
  check('standalone restart-only carries the selected port through the shim', r.status === 0 && readJson(trace(b)).pid !== restartOnlyPid && readJson(trace(b)).port === pb, r.output);
  r = await stop(b, pb); check('standalone restart owner remains stoppable', r.status === 0, r.output);
  // A start without supervisor whose own process is killed: its web server ends too, and the next start works.
  const direct = cli(b, ['start', '--port', String(pb)], { DODD_SUPERVISOR: '0' }); await ready(b, pb, direct);
  const directWeb = processSnapshot().get(readJson(trace(b)).pid); process.kill(readJson(receipt(b)).owner.pid, 'SIGKILL');
  check('a direct start that is killed takes its web server with it', await until(async () => !await listening(pb) && !sameProcess(directWeb, processSnapshot().get(directWeb.pid)), 10000), diagnostic(direct));
  await until(() => !alive(direct));
  const again = cli(b, ['start', '--port', String(pb)], { DODD_SUPERVISOR: '0' }); await ready(b, pb, again);
  r = await stop(b, pb); check('... and a new start runs and stops', r.status === 0 && !await listening(pb), r.output);

  const foreignWs = workspace('foreign'), foreignPort = await freePort();
  const foreignFile = path.join(tmp, 'foreign-next.mjs'); write(foreignFile, `import net from 'node:net';net.createServer().listen(${foreignPort},'127.0.0.1');`);
  const foreign = launch(process.execPath, [foreignFile], foreignWs, {}, false); check('owned foreign fixture listens', await until(() => listening(foreignPort)));
  const foreignIdentity = processSnapshot().get(foreign.pid);
  for (const action of ['start', 'open', 'update']) {
    r = await result(cli(foreignWs, [action, '--port', String(foreignPort)]));
    check(`${action} refuses a foreign listener and preserves it`, r.status !== 0 && await listening(foreignPort) && sameProcess(foreignIdentity, processSnapshot().get(foreign.pid)), r.output);
  }
  foreign.kill(); await until(() => !alive(foreign));
  }
  }

  {
  // Use the generated shim and real marker dispatch, replacing only the final
  // staging backend with a disposable owned listener (no shared staging copy).
  const stage = workspace('staging fixture'), stagePort = await freePort();
  write(path.join(stage, '.dodd/staging.json'), JSON.stringify({ from: b, port: stagePort }));
  const stageShim = process.platform === 'win32' ? 'start.bat' : 'start.sh';
  write(path.join(stage, stageShim), stagingLaunchers()[stageShim].replace(
    process.platform === 'win32' ? '%~dp0..\\dodd-core' : '$ws/../dodd-core',
    process.platform === 'win32' ? core : core.split(path.sep).join('/')));
  fs.chmodSync(path.join(stage, stageShim), 0o755);
  write(path.join(core, 'ops/scripts/staging.mjs'), `import fs from 'node:fs'; import path from 'node:path'; import net from 'node:net';
    import {registerDashboardOwner} from './lib/dashboard-ownership.mjs';
    const args=process.argv.slice(2), port=Number(args[args.indexOf('--port')+1]);
    fs.writeFileSync(path.join(process.env.DODD_HOME,'.dodd/staging-dispatch.json'),JSON.stringify(args));
    registerDashboardOwner(process.env.DODD_HOME,port); net.createServer().listen(port,'127.0.0.1');`);
  let r = await result(launch(process.execPath, [path.join(core, 'ops/scripts/update.mjs'), '--ws', stage, '--core', core, '--port', String(stagePort), '--restart-only'], stage));
  await ready(stage, stagePort);
  const dispatched = readJson(path.join(stage, '.dodd/staging-dispatch.json'));
  check('updater restarts through generated staging shim and marker', r.status === 0 && dispatched[0] === 'start' &&
    dispatched[dispatched.indexOf('--ws') + 1] === b && dispatched[dispatched.indexOf('--port') + 1] === String(stagePort), r.output);
  r = await stop(stage, stagePort); check('disposable staging backend stops through owned fallback', r.status === 0 && !await listening(stagePort), r.output);
  }

  {
  // A port that the MCP server cannot use: the dashboard starts, and the start, the log and the status say why the server does not run.
  write(path.join(core, 'services/mcp/bin/dodd-mcp.mjs'), `import http from 'node:http'; const arg=(n)=>process.argv[process.argv.indexOf(n)+1];
    http.createServer((req,res)=>{res.setHeader('content-type','application/json');res.end(JSON.stringify({ok:true,service:'dodd-mcp',pid:process.pid,workspace:arg('--ws')}));}).listen(Number(arg('--port')),'127.0.0.1');`);
  const ws = workspace('mcp port'), port = await freePort(), used = await freePort(), other = await freePort(), good = await freePort();
  const holder = net.createServer((s) => s.destroy()).listen(used, '127.0.0.1');
  const web = net.createServer((s) => { s.on('error', () => {}); s.resume(); s.end('HTTP/1.1 404 Not Found\r\ncontent-length: 0\r\nconnection: close\r\n\r\n'); }).listen(other, '127.0.0.1');
  const dash = await freePort();
  const another = http.createServer((req, res) => { res.setHeader('content-type', 'application/json');
    if (req.url.startsWith('/api/health')) return res.end(JSON.stringify({ schema: 'dodd.health/1', roles: { web: { pid: process.pid } } }));
    if (req.url === '/api/workspace-config') return res.end(JSON.stringify({ path: path.join(tmp, 'elsewhere', 'dodd.config.yaml') }));
    res.statusCode = 404; res.end('{}'); }).listen(dash, '127.0.0.1');
  const at = ['--port', String(port)], said = /The MCP server does not run/;
  for (const [value, why, more = {}] of [['abc', /DODD_MCP_PORT is not a port number from 1024 to 65535; unset it/], [String(used), new RegExp(`its port ${used} is used by another program; stop that program`)], [String(other), /is used by another program; stop that program/, { DODD_SUPERVISOR: '0' }],
    [String(dash), /serves the Dodd dashboard of another workspace; set DODD_MCP_PORT to a free port/], [String(good), null]]) {
    const right = (text) => (why ? why.test(text) && text.match(new RegExp(said, 'g')).length === 1 : !said.test(text));
    let r = await result(cli(ws, ['start', '--background', ...at], { DODD_MCP_PORT: value, ...more }, false));
    const record = readJson(receipt(ws)); if (record) owners.push({ ws, port, row: record.owner, background: true }); // before the check: a failed one leaves nothing running
    check(`DODD_MCP_PORT=${why ? value : 'a free port'}: the dashboard starts and the start ${why ? 'says why the MCP server does not run' : 'says nothing about MCP'}`, r.status === 0 && await listening(port) && right(r.output), r.output);
    const status = async (...a) => result(cli(ws, ['status', ...a, ...at], {}, false)); // a shell without DODD_MCP_PORT
    const settled = (s) => (why ? s.note : s.components.find((c) => c.name === 'mcp').state === 'ready');
    let json = null;
    for (let i = 0; i < 20 && !(json && settled(json)); i++) json = JSON.parse((await status('--json')).output);
    const mcp = json.components.find((c) => c.name === 'mcp');
    check('... dodd status --json has it as its note, with the codes as they were', json.running && (why ? right(json.note) && !json.healthy && ['down no-answer', 'down http-error', 'refused port-in-use'].includes(`${mcp.state} ${mcp.detail}`) : json.note === null && mcp.state === 'ready'), JSON.stringify(json));
    r = await status(); check('... dodd status says it too', r.status === 0 && right(r.output), r.output);
    r = await result(cli(ws, ['logs', '--lines', '200'], {}, false)); check('... and so does dodd logs', r.status === 0 && right(r.output.slice(r.output.lastIndexOf('background start: port'))), r.output);
    r = await result(cli(ws, ['stop', ...at], {}, false)); check('... and it stops', r.status === 0 && !await listening(port), r.output);
  }
  await new Promise((r) => holder.close(r));
  await new Promise((r) => web.close(r));
  another.closeAllConnections(); await new Promise((r) => another.close(r));
  }
  console.log(`stock-launch-port selftest: ${passed}/${passed} passed (${process.platform}/${process.arch})`);
} finally {
  if (owners.length) {
    const snap = processSnapshot();
    for (const owner of owners) {
      if (!sameProcess(owner.row, snap.get(owner.row.pid))) continue;
      // A background start is stopped with its runner, which would start the dashboard again.
      if (owner.background) await result(cli(owner.ws, ['stop', '--port', String(owner.port)], {}, false));
      else await stop(owner.ws, owner.port);
    }
  }
  for (const child of children) {
    if (!alive(child)) continue;
    if (process.platform === 'win32') spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    else { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ } }
    await until(() => !alive(child), 5000);
  }
  // A folder that is still in use must not hide which check failed.
  try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (error) { console.error(`left behind: ${tmp} (${error.code})`); }
}
