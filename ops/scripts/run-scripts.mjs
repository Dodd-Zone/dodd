#!/usr/bin/env node
// Run a package's selftest scripts concurrently with a bounded worker pool.
// Usage: node ../../ops/scripts/run-scripts.mjs [--concurrency N] [file ...] [--rs file ...] [--std file ...]
//   .ts / .tsx files run with --import tsx; .mjs / .js files run with bare Node.
//   --rs enables --conditions=react-server for following scripts; --std resets it.
import { spawn } from 'node:child_process';
import os from 'node:os';

const raw = process.argv.slice(2);
const defaultConc = Math.max(4, Math.min(6, os.availableParallelism?.() ?? os.cpus().length));
let concurrency = Number(process.env.DODD_SCRIPT_CONCURRENCY) || defaultConc;
let reactServer = false;
const entries = [];

for (let i = 0; i < raw.length; i++) {
  const a = raw[i];
  if (a === '--rs') {
    reactServer = true;
  } else if (a === '--std') {
    reactServer = false;
  } else if (a === '--concurrency' && raw[i + 1]) {
    concurrency = Math.max(1, Number(raw[++i]) || defaultConc);
  } else {
    entries.push({ file: a, reactServer });
  }
}

if (!entries.length) {
  console.error('run-scripts: no scripts specified');
  process.exit(2);
}

const env = { ...process.env, DODD_NO_BROWSER: '1' };
const started = Date.now();
const results = new Array(entries.length);
let cursor = 0;

function runOne(entry) {
  const args = [];
  if (entry.reactServer) args.push('--conditions=react-server');
  if (/\.tsx?$/i.test(entry.file)) args.push('--import', 'tsx');
  args.push(entry.file);

  return new Promise((resolve) => {
    const t0 = Date.now();
    const child = spawn(process.execPath, args, {
      cwd: process.cwd(),
      env,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', (err) => {
      resolve({ entry, code: 1, signal: null, ms: Date.now() - t0, stdout, stderr: `${stderr}\n${err.message}` });
    });
    child.on('close', (code, signal) => {
      resolve({ entry, code: code ?? (signal ? 1 : 0), signal, ms: Date.now() - t0, stdout, stderr });
    });
  });
}

async function worker() {
  while (true) {
    const idx = cursor++;
    if (idx >= entries.length) return;
    results[idx] = await runOne(entries[idx]);
  }
}

await Promise.all(Array.from({ length: Math.min(concurrency, entries.length) }, () => worker()));

const failed = results.filter((r) => r.code !== 0 || r.signal);
const totalSec = ((Date.now() - started) / 1000).toFixed(2);

for (const r of failed) {
  console.error(`\nFAIL ${r.entry.file} (exit=${r.code}${r.signal ? `, signal=${r.signal}` : ''}, ${(r.ms / 1000).toFixed(2)}s)`);
  if (r.stdout.trim()) console.error(r.stdout.trimEnd());
  if (r.stderr.trim()) console.error(r.stderr.trimEnd());
}

if (failed.length) {
  console.error(`\nrun-scripts: ${entries.length - failed.length}/${entries.length} passed, ${failed.length} failed (${totalSec}s)`);
  process.exit(1);
}

console.log(`run-scripts: ${entries.length}/${entries.length} passed (${totalSec}s, concurrency=${Math.min(concurrency, entries.length)})`);
