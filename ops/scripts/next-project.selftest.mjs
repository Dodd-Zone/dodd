#!/usr/bin/env node
// Real Next setup/dev and route validators; no workspace services or scheduler.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { closeNextProject, nextProject } from './lib/next-project.mjs';
import { dashboardEnvironment } from './lib/launch-port.mjs';

const app = fileURLToPath(new URL('../../apps/control-plane/', import.meta.url));
const require = createRequire(path.join(app, 'package.json'));
const fixture = fs.mkdtempSync(path.join(app, '.next-project-test-'));
const children = [];
const ports = [];
const write = (name, text) => { const f = path.join(fixture, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const snapshot = () => ['tsconfig.json', 'next-env.d.ts'].map(f => fs.readFileSync(path.join(fixture, f), 'utf8'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function freePort() {
  const server = net.createServer();
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  await new Promise(r => server.close(r));
  return [38472, 38473, 38474, 38475, ...ports].includes(port) ? freePort() : port;
}
const invoke = (bin, args, cwd, env) => {
  const r = spawnSync(process.execPath, [require.resolve(bin), ...args], { cwd, env, encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stdout + r.stderr);
};
try {
  fs.symlinkSync(path.join(app, 'node_modules'), path.join(fixture, 'node_modules'), 'junction');
  write('package.json', '{"private":true}');
  write('next.config.mjs', `import config from ${JSON.stringify(pathToFileURL(path.join(app, 'next.config.mjs')).href)};export default config;`);
  write('tsconfig.json', JSON.stringify({ compilerOptions: { target: 'ES2022', lib: ['dom', 'es2022'], strict: true, skipLibCheck: true, noEmit: true, jsx: 'preserve', moduleResolution: 'bundler', module: 'esnext', esModuleInterop: true }, include: ['app/**/*.tsx', 'next-env.d.ts'], exclude: ['node_modules'] }));
  write('next-env.d.ts', '// shared editor declaration sentinel\n');
  write('app/layout.tsx', `import type {ReactNode} from 'react'; export default function Layout({children}:{children:ReactNode}) { return <html><body>{children}</body></html>; }`);
  write('app/page.tsx', `export default function Page() { return <main>isolated selected port</main>; }`);
  const before = snapshot();
  assert.equal(nextProject(fixture, {}, 38472), fixture, 'default project contract is preserved without starting it');
  for (let i = 0; i < 2; i++) ports.push(await freePort());
  const projects = ports.map(port => {
    const env = dashboardEnvironment({ ...process.env, NEXT_TELEMETRY_DISABLED: '1', DODD_SCHEDULER: '0' }, port);
    const cwd = nextProject(fixture, env, port);
    invoke('next/dist/bin/next', ['typegen'], cwd, env);
    invoke('typescript/bin/tsc', ['--noEmit', '--project', path.join(cwd, 'tsconfig.json')], cwd, env);
    assert.ok(fs.readFileSync(path.join(cwd, 'next-env.d.ts'), 'utf8').includes(`.next-port-${port}/types/routes.d.ts`));
    assert.deepEqual(snapshot(), before, 'real Next setup must not alter shared config/declarations');
    const child = spawn(process.execPath, [require.resolve('next/dist/bin/next'), 'dev', '-H', '127.0.0.1', '-p', String(port)], { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    child.output = ''; child.stdout.on('data', d => child.output += d); child.stderr.on('data', d => child.output += d);
    children.push(child);
    return { cwd, env, port, child };
  });
  for (const { port, child } of projects) {
    const deadline = Date.now() + 60000;
    let ok = false;
    do {
      try { const r = await fetch(`http://127.0.0.1:${port}`, { signal: AbortSignal.timeout(15000) }); ok = r.ok && (await r.text()).includes('isolated selected port'); } catch { /* still starting */ }
      if (!ok) await sleep(200);
    } while (!ok && child.exitCode === null && Date.now() < deadline);
    assert.ok(ok, child.output);
  }
  assert.deepEqual(snapshot(), before, 'concurrent Next dev must leave shared files unchanged');
  // A real generated validator must still reject an invalid page export.
  write('app/page.tsx', `export default function Page() { return <main>fixture</main>; } export const invalidPageExport = 1;`);
  await sleep(1000);
  for (const { cwd, env } of projects) {
    const r = spawnSync(process.execPath, [require.resolve('typescript/bin/tsc'), '--noEmit', '--project', path.join(cwd, 'tsconfig.json')], { cwd, env, encoding: 'utf8', windowsHide: true });
    assert.notEqual(r.status, 0, 'route validators must remain active');
    assert.match(r.stdout + r.stderr, /invalidPageExport/);
  }
  console.log(`next-project selftest: real Next ${require('next/package.json').version} setup, two dev ports, shared file preservation and route validator negative controls passed (${process.platform}/${process.arch})`);
} finally {
  for (const port of ports) closeNextProject(path.join(fixture, `.next-launch-${port}`));
  for (const child of children) {
    if (child.exitCode !== null) continue;
    // Only process trees created by this fixture; no listener/name discovery.
    if (process.platform === 'win32') spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    else child.kill('SIGTERM');
    if (child.exitCode === null) await new Promise(resolve => child.once('close', resolve));
  }
  // Verified unique temporary directory, nested below this app; rm unlinks junctions.
  fs.rmSync(fixture, { recursive: true, force: true });
}
