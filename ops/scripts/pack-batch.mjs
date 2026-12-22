#!/usr/bin/env node
// See docs/pack-batch.md. The prepare JSON is the review record and retry input.
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import { batch } from './lib/pack-batch.mjs';
import { github, ownerPreflight } from './lib/pack-github.mjs';
import { runGh } from './lib/gh.mjs';
import { readPackManifestFile } from '../../packages/core-lib/src/pack-host.mjs';
import { isMainModule } from '../../packages/core-lib/src/is-main.mjs';

// The owner's own gh login: the active gh account, never GH_TOKEN (that is the App token here). Null when none.
export function ghOwnerToken(env = process.env) {
  const clean = { ...env };
  for (const key of ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'DODD_GH_ACCOUNTS']) delete clean[key];
  const r = runGh(['auth', 'token', '--hostname', 'github.com'], { env: clean });
  const found = r.status === 0 ? r.stdout.trim() : '';
  return found && !/\s/.test(found) ? found : null;
}

export async function run(args, token, request, ownerToken = ghOwnerToken) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
    prepare: { type: 'boolean' }, release: { type: 'string' }, minutes: { type: 'string' },
    adopted: { type: 'string', multiple: true },
  } });
  const [version, candidate] = positionals;
  const target = /^\d+\.\d+$/.test(version) ? version + '.0' : version;
  const minutes = Number(values.minutes ?? 90);
  if (positionals.length !== 2 || (values.prepare && values.release !== undefined) ||
      values.release === '' || !Number.isInteger(minutes) || minutes < 0 || minutes > 240) {
    throw Error('usage: pack-batch.mjs <major.minor[.patch]> <candidate-sha> [--prepare | --release reviewed.json] [--adopted dodd.pack.yaml]... [--minutes 90]');
  }
  const mode = values.release ? 'release' : values.prepare ? 'prepare' : 'preview';
  const writable = mode !== 'preview';
  if (writable && !token) throw Error('Set GH_TOKEN for pack writes');
  const review = values.release ? JSON.parse(fs.readFileSync(values.release, 'utf8').replace(/^\uFEFF/, '')) : undefined;
  const adopted = (values.adopted ?? []).map(file => {
    const read = readPackManifestFile(file);
    if (!read.ok) throw Error(`invalid adopted manifest ${file}: ${read.errors[0].message}`);
    return { id: read.manifest.id, version: read.manifest.version, range: read.manifest.host.core };
  });
  const deadline = Date.now() + minutes * 60_000;
  const wait = async () => {
    if (!writable || Date.now() + 30_000 > deadline) return false;
    await sleep(30_000);
    return true;
  };
  // The App token makes every write but the release tag, which only the owner may create.
  const tagToken = mode === 'release' ? ownerToken() : undefined;
  const preflight = repos => ownerPreflight(request ?? fetch, tagToken, repos);
  return batch({ target, candidate, mode, review, adopted, api: github(token, writable, request, tagToken), wait, preflight });
}

// 1: not ready to release (pending, failed or needed work, a candidate that moved during the run, or an
// adopted pack the target would break). 2: a command, global validation or start-up error.
export function exitCode(report) {
  const done = ['compatible', 'verified', 'published'];
  return !report.current || report.adopted.some(a => !a.compatible) || report.packs.some(p => !done.includes(p.state)) ? 1 : 0;
}

if (isMainModule(import.meta.url)) {
  try {
    const report = await run(process.argv.slice(2), process.env.GH_TOKEN);
    console.log(JSON.stringify(report, null, 2));
    process.exitCode = exitCode(report);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
