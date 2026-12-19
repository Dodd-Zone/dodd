#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { batch } from './lib/pack-batch.mjs';
import { github } from './lib/pack-github.mjs';
import { isMainModule } from '../../packages/core-lib/src/is-main.mjs';

export async function run(args, token, request) {
  const { positionals } = parseArgs({ args, allowPositionals: true });
  const [version, candidate] = positionals;
  const target = /^\d+\.\d+$/.test(version) ? version + '.0' : version;
  if (positionals.length !== 2) throw Error('usage: pack-batch.mjs <major.minor[.patch]> <candidate-sha>');
  return batch({ target, candidate, api: github(token, request) });
}

if (isMainModule(import.meta.url)) {
  try {
    const report = await run(process.argv.slice(2), process.env.GH_TOKEN);
    console.log(JSON.stringify(report, null, 2));
    if (!report.current || report.packs.some(p => ['failed', 'pending'].includes(p.state))) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
