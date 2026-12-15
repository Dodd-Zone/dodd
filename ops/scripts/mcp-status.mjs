#!/usr/bin/env node
import fs from 'node:fs';
import { probeMcpBridge } from './lib/mcp-status-probe.mjs';

const argv = process.argv.slice(2);
if (argv.includes('--help')) {
  console.log('Usage: node ops/scripts/mcp-status.mjs [--tool <name> [--args-file <json-file>]]\nInitialize the local authenticated bridge and optionally invoke an explicitly selected tool. Tool calls may have side effects. Only status categories are printed.');
  process.exit(0);
}
let tool; let args = {}; let argsSupplied = false;
try {
  for (let i = 0; i < argv.length; i += 2) {
    if (!argv[i + 1]) throw new Error();
    if (argv[i] === '--tool' && tool === undefined) tool = argv[i + 1];
    else if (argv[i] === '--args-file' && !argsSupplied) {
      if (fs.statSync(argv[i + 1]).size > 1024 * 1024) throw new Error();
      args = JSON.parse(fs.readFileSync(argv[i + 1], 'utf8'));
      argsSupplied = true;
    }
    else throw new Error();
  }
  if (!tool && argv.includes('--args-file')) throw new Error();
  const result = await probeMcpBridge({ tool, args });
  console.log(JSON.stringify(result));
  process.exitCode = result.status === 'ok' ? 0 : 1;
} catch {
  console.log(JSON.stringify({ status: 'configuration-error' }));
  process.exitCode = 1;
}
