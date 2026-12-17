#!/usr/bin/env node
// See docs/pack-batch.md. The prepare JSON is the review record and retry input.
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import { batch } from './lib/pack-batch.mjs';
import { github } from './lib/pack-github.mjs';
import { isMainModule } from '../../packages/core-lib/src/is-main.mjs';

export async function run(args, token, request) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
    prepare: { type: 'boolean' }, release: { type: 'string' }, minutes: { type: 'string' },
  } });
  const [version, candidate] = positionals;
  const target = /^\d+\.\d+$/.test(version) ? version + '.0' : version;
  const minutes = Number(values.minutes ?? 90);
  if (positionals.length !== 2 || (values.prepare && values.release !== undefined) ||
      values.release === '' || !Number.isInteger(minutes) || minutes < 0 || minutes > 240) {
    throw Error('usage: pack-batch.mjs <major.minor[.patch]> <candidate-sha> [--prepare | --release reviewed.json] [--minutes 90]');
  }
  const mode = values.release ? 'release' : values.prepare ? 'prepare' : 'preview';
  const writable = mode !== 'preview';
  if (writable && !token) throw Error('Set GH_TOKEN for pack writes');
  const review = values.release ? JSON.parse(fs.readFileSync(values.release, 'utf8').replace(/^\uFEFF/, '')) : undefined;
  const deadline = Date.now() + minutes * 60_000;
  const wait = async () => {
    if (!writable || Date.now() + 30_000 > deadline) return false;
    await sleep(30_000);
    return true;
  };
  return batch({ target, candidate, mode, review, api: github(token, writable, request), wait });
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
