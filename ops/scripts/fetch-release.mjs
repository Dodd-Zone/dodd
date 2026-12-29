#!/usr/bin/env node
// Download and verify a core release artifact into <org>/versions/cache/, by hand
// (lib/release-fetch.mjs; docs/shipping.md, "Release artifacts from GitHub"). It
// checks and caches only: nothing is extracted, installed or run.
//
//   node ops/scripts/fetch-release.mjs --org <org> [--tag vX.Y.Z] [--from <folder>] [--platform win32-x64] [--json]
import path from 'node:path';
import { isMainModule } from '../../packages/core-lib/src/is-main.mjs';
import { CORE_NAME, CORE_REPO } from './lib/release-artifact.mjs';
import { FetchError, MAIN_BRANCH, fetchRelease } from './lib/release-fetch.mjs';
import { versionsRoot } from './lib/versions.mjs';

const USAGE = 'usage: fetch-release.mjs (--org <org> | --cache <dir>) [--tag vX.Y.Z] [--from <folder>] [--platform <platform>-<arch>] [--json]';

export function parseArgs(argv) {
  const o = { json: false };
  const value = (i) => {
    if (argv[i + 1] === undefined || argv[i + 1].startsWith('--')) throw new FetchError('usage', `${argv[i]} needs a value. ${USAGE}`);
    return argv[i + 1];
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--org') o.cache = path.join(versionsRoot(path.resolve(value(i++))), 'cache');
    else if (a === '--cache') o.cache = path.resolve(value(i++));
    else if (a === '--tag') o.tag = value(i++);
    else if (a === '--from') o.from = path.resolve(value(i++));
    else if (a === '--platform') {
      const m = /^([a-z0-9]+)-([a-z0-9]+)$/.exec(value(i++));
      if (!m) throw new FetchError('usage', `--platform takes <platform>-<arch>, for example win32-x64. ${USAGE}`);
      [o.platform, o.arch] = [m[1], m[2]];
    } else if (a === '--json') o.json = true;
    else throw new FetchError('usage', `unknown argument ${a}. ${USAGE}`);
  }
  if (!o.cache) throw new FetchError('usage', `--org or --cache is required. ${USAGE}`);
  return o;
}

export async function main(argv, log = console.log) {
  const o = parseArgs(argv);
  const res = await fetchRelease({
    repo: CORE_REPO, name: CORE_NAME, tag: o.tag ?? null, from: o.from ?? null, cacheDir: o.cache,
    ...(o.platform ? { platform: o.platform, arch: o.arch } : {}),
  });
  const r = res.receipt;
  if (o.json) log(JSON.stringify({ dir: res.dir, receipt: r }, null, 2));
  else {
    log(`[fetch-release] ${r.assets.tarball.name}: digests and manifest match (${res.manifest.totals.files} files, commit ${r.commit.slice(0, 12)})`);
    log(`[fetch-release]   sha256 ${r.assets.tarball.sha256} (${r.assets.sums.name})`);
    log(`[fetch-release]   on ${MAIN_BRANCH}: ${r.onMain}; attestation: ${r.attestation.result}${r.attestation.reason ? ` (${r.attestation.reason})` : ''}`);
    if (r.attestation.result === 'not-checked') log(`[fetch-release]   without an attestation, only the release's own ${r.assets.sums.name} ties these bytes to ${r.repo}`);
    log(`[fetch-release]   cached in ${res.dir}`);
  }
  return res;
}

if (isMainModule(import.meta.url)) {
  try {
    await main(process.argv.slice(2));
  } catch (e) {
    console.error(`[fetch-release] ${e instanceof FetchError ? `refused (${e.code})` : 'failed'}: ${e.message}`);
    process.exit(1);
  }
}
