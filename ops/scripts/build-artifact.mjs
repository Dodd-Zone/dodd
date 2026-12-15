#!/usr/bin/env node
// Build the core's release artifact for this machine's platform (docs/shipping.md,
// "Release artifacts"). The release workflow runs it on each OS; a maintainer can
// run it to test an artifact locally.
//
//   node ops/scripts/build-artifact.mjs --tag v<X.Y.Z> --out <dir> [--repo <core checkout>]
//        [--work <empty dir>] [--keep-work] [--keep-swc] [--skip-typecheck]
//        [--no-install] [--no-build] [--dry-run]
//
// Steps:
//   1. resolve the tag in --repo (default: this checkout) to its commit; package.json at
//      the tag must carry the tag's version; refuse when a NEXT_PUBLIC_* variable is set
//      (Next would bake it into the shipped build);
//   2. build tree: the tag's files (git archive) + `pnpm install --frozen-lockfile` with
//      the hoisted linker + `next build` (`--skip-typecheck`: CI already typechecked);
//   3. ship tree: the tag's files again + the production install (`--prod`, hoisted)
//      + ensure-native + the build tree's `.next` without `cache/`;
//   4. prune (lib/release-artifact.mjs corePruneRules), write dodd-release.json, and
//      write into --out: the tarball, `<stem>.dodd-release.json` and `<tarball>.sha256`.
// `--no-install` / `--no-build` skip the install and build steps (a tree-only artifact,
// for tests). The work folder is deleted afterwards unless --keep-work.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isMainModule } from '../../packages/core-lib/src/is-main.mjs';
import { runPnpm } from './lib/pnpm.mjs';
import {
  CORE_NAME, CORE_REPO, NEXT_BUILD_ID, artifactFileName, assembleArtifact, corePruneRules, readTar, removeTree, writeEntries,
} from './lib/release-artifact.mjs';

const SELF = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const HOISTED = '--config.node-linker=hoisted';

class Refusal extends Error {}
const refuse = (msg) => {
  throw new Refusal(msg);
};

export function parseArgs(argv) {
  const o = { repo: SELF, keepWork: false, keepSwc: false, skipTypecheck: false, install: true, build: true, dryRun: false };
  const value = (i) => {
    if (argv[i + 1] === undefined || argv[i + 1].startsWith('--')) refuse(`${argv[i]} needs a value`);
    return argv[i + 1];
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--tag') o.tag = value(i++);
    else if (a === '--out') o.out = path.resolve(value(i++));
    else if (a === '--repo') o.repo = path.resolve(value(i++));
    else if (a === '--work') o.work = path.resolve(value(i++));
    else if (a === '--keep-work') o.keepWork = true;
    else if (a === '--keep-swc') o.keepSwc = true;
    else if (a === '--skip-typecheck') o.skipTypecheck = true;
    else if (a === '--no-install') o.install = false;
    else if (a === '--no-build') o.build = false;
    else if (a === '--dry-run') o.dryRun = true;
    else refuse(`unknown argument ${a}`);
  }
  if (!/^v\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(o.tag || '')) refuse('--tag v<X.Y.Z> is required');
  if (!o.out) refuse('--out <dir> is required');
  if (o.build && !o.install) refuse('--no-install needs --no-build: next build needs the install');
  return o;
}

/** Environment problems that would make the build depend on this machine. */
export function buildEnvProblems(env = process.env) {
  const pub = Object.keys(env).filter((k) => k.startsWith('NEXT_PUBLIC_'));
  return pub.length ? [`unset ${pub.join(', ')}: Next bakes NEXT_PUBLIC_* values into the build`] : [];
}

const git = (repo, args, opts = {}) => execFileSync('git', ['-C', repo, ...args], { stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 30, ...opts });

/** The tag's commit, commit time and version, refusing when package.json at the tag disagrees. */
export function resolveTag(repo, tag) {
  let commit;
  try {
    commit = git(repo, ['rev-parse', '--verify', '--quiet', `${tag}^{commit}`], { encoding: 'utf8' }).trim();
  } catch {
    refuse(`no tag ${tag} in ${repo}`);
  }
  const epoch = Number(git(repo, ['show', '-s', '--format=%ct', commit], { encoding: 'utf8' }).trim());
  const version = tag.slice(1);
  const pkg = JSON.parse(git(repo, ['show', `${commit}:package.json`], { encoding: 'utf8' }));
  if (pkg.version !== version) refuse(`package.json at ${tag} says ${pkg.version}, not ${version}`);
  return { commit, epoch, version };
}

function exportTree(repo, commit, dir) {
  writeEntries(dir, readTar(git(repo, ['archive', '--format=tar', commit])));
}

function step(name, fn) {
  const t = Date.now();
  console.log(`[build-artifact] ${name}`);
  const r = fn();
  console.log(`[build-artifact]   done in ${((Date.now() - t) / 1000).toFixed(1)} s`);
  return r;
}

function pnpm(args, cwd, env) {
  const code = runPnpm(args, { cwd, env });
  if (code !== 0) refuse(`pnpm ${args.join(' ')} failed (exit ${code})`);
}

/** Run the steps; returns assembleArtifact's result. */
export async function build(o, env = process.env) {
  const problems = buildEnvProblems(env);
  if (problems.length) refuse(problems.join('; '));
  const { commit, epoch, version } = resolveTag(o.repo, o.tag);
  const release = {
    kind: 'core', name: CORE_NAME, repo: CORE_REPO, version, commit, sourceDateEpoch: epoch,
    platform: process.platform, arch: process.arch, node: { version: process.version, abi: process.versions.modules },
  };
  const name = artifactFileName(release);
  if (o.dryRun) {
    console.log(`[build-artifact] would build ${name} from ${o.tag} (${commit}) into ${o.out}`);
    return { manifest: null, dryRun: true, artifact: name };
  }
  const work = o.work ?? fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-artifact-'));
  if (fs.existsSync(work) && fs.readdirSync(work).length) refuse(`--work ${work} is not empty`);
  const buildDir = path.join(work, 'build');
  const shipDir = path.join(work, 'ship');
  const childEnv = { ...env, NEXT_TELEMETRY_DISABLED: '1', DODD_NO_BROWSER: '1' };
  delete childEnv.DODD_DIST_DIR;
  delete childEnv.DODD_HOME;
  try {
    if (o.build) {
      step(`build tree: export ${o.tag}`, () => exportTree(o.repo, commit, buildDir));
      step('build tree: pnpm install (hoisted)', () => pnpm(['install', '--frozen-lockfile', HOISTED], buildDir, childEnv));
      const buildEnv = o.skipTypecheck ? { ...childEnv, DODD_SKIP_BUILD_TYPECHECK: '1' } : childEnv;
      step('build tree: next build', () => pnpm(['--filter', '@dodd/control-plane', 'build'], buildDir, buildEnv));
    }
    step(`ship tree: export ${o.tag}`, () => exportTree(o.repo, commit, shipDir));
    if (o.install) {
      step('ship tree: pnpm install --prod (hoisted)', () => pnpm(['install', '--prod', '--frozen-lockfile', HOISTED], shipDir, childEnv));
      const state = path.join(shipDir, 'node_modules', '.modules.yaml');
      if (!fs.existsSync(state) || !/^nodeLinker: hoisted$/m.test(fs.readFileSync(state, 'utf8'))) refuse('the production install was not hoisted');
      step('ship tree: ensure-native', () => {
        const r = spawnSync(process.execPath, [path.join(shipDir, 'ops', 'scripts', 'ensure-native.mjs')], { cwd: shipDir, env: childEnv, stdio: 'inherit' });
        if (r.status !== 0) refuse('ensure-native failed in the ship tree');
      });
    }
    if (o.build) {
      const from = path.join(buildDir, 'apps', 'control-plane', '.next');
      const cache = path.join(from, 'cache');
      step('ship tree: copy .next', () => fs.cpSync(from, path.join(shipDir, 'apps', 'control-plane', '.next'), {
        recursive: true, verbatimSymlinks: true, filter: (src) => src !== cache && !src.startsWith(cache + path.sep),
      }));
    }
    const res = await assembleArtifact({
      root: shipDir, outDir: o.out, release, buildIdFile: NEXT_BUILD_ID,
      prune: corePruneRules({ platform: process.platform, arch: process.arch, keepSwc: o.keepSwc }),
    });
    const m = res.manifest;
    console.log(`[build-artifact] ${m.artifact}: ${m.totals.files} files, ${(m.totals.bytes / 1e6).toFixed(1)} MB unpacked, `
      + `${(fs.statSync(res.tarball).size / 1e6).toFixed(1)} MB packed, ${m.links.length} links, buildId ${m.buildId ?? 'none'}`);
    for (const p of m.pruned) console.log(`[build-artifact]   pruned ${p.rule}: ${p.paths.length} path(s)`);
    console.log(`${res.sha256}  ${m.artifact}`);
    return res;
  } finally {
    if (o.keepWork) console.log(`[build-artifact] work folder kept: ${work}`);
    else removeTree(work);
  }
}

if (isMainModule(import.meta.url)) {
  try {
    await build(parseArgs(process.argv.slice(2)));
  } catch (e) {
    console.error(`[build-artifact] ${e instanceof Refusal ? 'refused' : 'failed'}: ${e.message}`);
    process.exit(1);
  }
}
