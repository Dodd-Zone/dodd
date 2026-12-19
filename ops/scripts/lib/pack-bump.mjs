// Only the official layouts. Refuse drift instead of guessing at contract or workflow edits.
import { createRequire } from 'node:module';
import { parsePackManifest } from '../../../packages/core-lib/src/pack-host.mjs';
import { compareVersions } from '../../../packages/core-lib/src/version.mjs';
import { assembleRelease, isFragmentPath } from './changelog-fragments.mjs';

const YAML = createRequire(new URL('../../../packages/core-lib/package.json', import.meta.url))('yaml');
export const parseYaml = text => YAML.parse(text);
export const caller = '.github/workflows/pack-release.yml';
export const contract = 'scripts/contract.selftest.mjs';
export const sha = /^[0-9a-f]{40}$/;
export const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export function requireThat(ok, message) {
  if (!ok) throw Error(message);
}

export function manifest(text, id) {
  const parsed = parsePackManifest(text);
  requireThat(parsed.ok && parsed.manifest.id === id && versionPattern.test(parsed.manifest.version),
    'invalid pack manifest or identity');
  return parsed.manifest;
}

function once(text, re, replacement) {
  requireThat([...text.matchAll(re)].length === 1, 'unexpected pack layout for ' + re.source);
  return text.replace(re, () => replacement);
}

// A pack's ci.yml can test one chosen core only if workflow_dispatch has a core-ref input and the
// matrix job is named for it. Returns that job's operating systems, or null.
export function dispatchMatrix(text) {
  const { on, jobs } = YAML.parse(text);
  const job = Object.values(jobs ?? {}).find(j => String(j.name).includes('inputs.core-ref'));
  const os = job?.strategy?.matrix?.os;
  return Object.hasOwn(on?.workflow_dispatch?.inputs ?? {}, 'core-ref') && Array.isArray(os) && os.length ? os : null;
}

// The pilot caller must already be active on the default branch for workflow_dispatch.
function pin(text, candidate) {
  const { on, jobs } = YAML.parse(text);
  const old = jobs.test.with.candidate;
  const producer = jobs.release.uses.split('@')[1];
  requireThat(Object.hasOwn(on, 'workflow_dispatch') && on.release.types.join() === 'published' &&
    jobs.rehearse.if === "github.event_name == 'workflow_dispatch'" &&
    jobs.release.if === "github.event_name == 'release' && !github.event.release.prerelease && !github.event.release.draft" &&
    Object.keys(jobs).length === 3 && !Object.values(jobs).some(job => job.secrets) &&
    jobs.test.uses === './.github/workflows/ci.yml' && sha.test(old) && sha.test(producer), 'activate pinned pack pilot first');
  for (const [job, file] of [[jobs.release, 'release'], [jobs.rehearse, 'build']]) {
    requireThat(job.uses === `Dodd-Zone/.github/.github/workflows/pack-${file}.yml@${producer}` &&
      job.needs === 'test' && job.with['core-sha'] === old && job.with.dist === '${{ needs.test.outputs.dist }}',
    'unexpected pack producer');
  }
  const keys = /^      (candidate|core-sha): [0-9a-f]{40}$/gm;
  requireThat([...text.matchAll(keys)].length === 3, 'unexpected candidate pins');
  return { text: text.replace(keys, '      $1: ' + candidate), producer };
}

function boundaries(text, version, next) {
  const rows = text.match(/^    \["\d+\.\d+\.\d+", (true|false)\],$/gm);
  requireThat(rows?.length >= 3 && text.includes(rows.join('\n')), 'unexpected contract gate table');
  const prior = rows.filter(row => compareVersions(JSON.parse(row.trim().slice(0, -1))[0], version) < 0);
  const table = [...prior, `    ["${version}", true],`, `    ["${version.replace(/\.0$/, '.99')}", true],`,
    `    ["${next}", false],`];
  return text.replace(rows.join('\n'), table.join('\n'));
}

export async function bump({ id, target, candidate, date, paths, read }) {
  const [major, minor] = target.split('.').map(Number);
  const next = `${major}.${minor + 1}.0`;
  const yaml = await read('dodd.pack.yaml');
  const current = manifest(yaml, id);
  const pkg = await read('package.json');
  const [a, b, c] = current.version.split('.').map(Number);
  const version = `${a}.${b}.${c + 1}`;
  requireThat(JSON.parse(pkg).version === current.version && versionPattern.test(version), 'package version mismatch');
  const old = /^>=(\d+\.\d+\.0) <(\d+\.\d+\.0)$/.exec(current.host.core);
  requireThat(old && old[2] === target && compareVersions(old[1], target) <= 0, 'review non-adjacent host range');
  const range = `>=${old[1]} <${next}`;
  // The pilot caller is optional: a tag-only pack has none and needs no producer.
  const pinned = paths.has(caller) ? pin(await read(caller), candidate) : {};
  const files = {
    ...(pinned.text && { [caller]: pinned.text }),
    'package.json': once(pkg, /^  "version": "[0-9.]+",$/gm, `  "version": "${version}",`),
    'dodd.pack.yaml': once(once(yaml, /^version: [0-9.]+$/gm, 'version: ' + version),
      /^  core: ">=[0-9.]+ <[0-9.]+"$/gm, `  core: "${range}"`),
  };
  // These two historical notes describe the former two-minor exception.
  files['dodd.pack.yaml'] = files['dodd.pack.yaml']
    .replace(/# The core's shim runs .*?\n# Tested on core 0\.60\.0 and on a core 0\.61 development build\.\n/s,
      '# Agent sync imports core internals. Recheck them on every minor.\n')
    .replace(/^# The upper bound stays below [\d.]+ because/m, '# The upper bound stays below ' + major + '.' + (minor + 1) + ' because');
  const check = manifest(files['dodd.pack.yaml'], id);
  requireThat(check.host.core === range && check.version === version &&
    JSON.parse(files['package.json']).version === version, 'invalid generated pack');
  if (id !== 'agent-integration') files[contract] = boundaries(await read(contract), target, next);

  let changelog = await read('CHANGELOG.md');
  if (!/^## Unreleased/m.test(changelog)) changelog = once(changelog, /^# Changelog$/gm, '# Changelog\n\n## Unreleased');
  const fragments = [];
  for (const file of [...paths].filter(isFragmentPath).sort()) {
    fragments.push({ file, text: await read(file) });
    files[file] = null;
  }
  const summary = `Support Dodd ${major}.${minor}.x — host.core is ${range}. The minimum core version is unchanged.`;
  fragments.push({ file: `${date}-core-compatibility.md`, text: `---\ntype: Changed\nsummary: "${summary}"\n---\n` });
  const notes = assembleRelease({ changelog, version, date, fragments, name: id });
  requireThat(!notes.problems.length, notes.problems.join(', '));
  const note = `changelog/${version}.md`;
  requireThat(!paths.has(note) && !changelog.split('\n').some(line => line.split(' ')[1] === version && line.startsWith('## ')),
    'changelog collision');
  files[note] = notes.releaseText;
  files['CHANGELOG.md'] = notes.changelog;
  return { files, version, range, producer: pinned.producer, summary };
}
