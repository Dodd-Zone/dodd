#!/usr/bin/env node
// lib/powershell.mjs: other letters and typographic apostrophes reach Windows PowerShell as written.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { psQuote, writePsFile } from './powershell.mjs';

assert.equal(psQuote("a'b\u2019c"), "'a''b\u2019\u2019c'");
const upgrade = fs.readFileSync(new URL('../upgrade.mjs', import.meta.url), 'utf8');
assert.ok(upgrade.includes('writePsFile(file, ps)') && !upgrade.includes('const psQuote'), 'upgrade.mjs writes its process listing with the shared functions');
if (process.platform === 'win32') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-'));
  const folder = 'C:\\\\x\\\\\u0574\u0561\u057f\u0575\u0561\u0576 \u043f\u0430\u043f\u043a\u0430 \u2019';
  writePsFile(path.join(dir, 'a.ps1'), `[Console]::WriteLine((-join ([int[]][char[]]${psQuote(folder)} | ForEach-Object { '{0:x4}' -f $_ })))`);
  assert.equal(fs.readFileSync(path.join(dir, 'a.ps1'))[0], 0xef, 'the file starts with a byte-order mark');
  const out = execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(dir, 'a.ps1')], { encoding: 'utf8', windowsHide: true }).trim();
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(out, [...folder].map((c) => c.charCodeAt(0).toString(16).padStart(4, '0')).join(''));
}
console.log('powershell selftest: passed');
