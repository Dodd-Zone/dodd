#!/usr/bin/env node
// lib/powershell.mjs: other letters and typographic apostrophes reach Windows PowerShell as written.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { psQuote, writePsFile } from './powershell.mjs';

assert.equal(psQuote("a'b\u2019c"), "'a''b\u2019\u2019c'");
const upgrade = fs.readFileSync(new URL('../upgrade.mjs', import.meta.url), 'utf8');
assert.ok(upgrade.includes('writePsFile(file, ps)') && !upgrade.includes('const psQuote'), 'upgrade.mjs writes its process listing with the shared functions');

if (process.platform === 'win32') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-'));
  const file = path.join(dir, 'a.ps1');
  const hex = (s) => [...s].map((c) => c.charCodeAt(0).toString(16).padStart(4, '0')).join('');
  /** Prints the text of the literal as PowerShell got it, so no code page of the output is in the way. */
  const script = (literal) => `[Console]::WriteLine((-join ([int[]][char[]]${literal} | ForEach-Object { '{0:x4}' -f $_ })))`;
  const run = (...args) => spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', ...args], { encoding: 'utf8', windowsHide: true, timeout: 60_000 });
  // As a PC with code page 1252 reads a script file: a byte-order mark still wins over it.
  const as1252 = () => run('-Command', `& ([scriptblock]::Create([IO.File]::ReadAllText(${psQuote(file)}, [Text.Encoding]::GetEncoding(1252))))`);
  try {
    const curly = 'C:\\x\\a\u2019b';
    writePsFile(file, script(psQuote(curly)));
    assert.equal(run('-File', file).stdout.trim(), hex(curly));
    writePsFile(file, script(`'${curly}'`)); // the typographic apostrophe left single ends the literal
    assert.notEqual(run('-File', file).status, 0, 'an apostrophe that is not doubled is an error');

    const armenian = 'C:\\x\\\u0540\u0561\u0575\u0565\u0580\u0565\u0576';
    writePsFile(file, script(psQuote(armenian)));
    assert.equal(as1252().stdout.trim(), hex(armenian));
    fs.writeFileSync(file, script(psQuote(armenian)));
    assert.notEqual(as1252().stdout.trim(), hex(armenian), 'without the mark those letters are lost');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
console.log('powershell selftest: passed');
