// Only the official layouts. Refuse drift instead of guessing at contract or workflow edits.
import { createRequire } from 'node:module';
import { parsePackManifest } from '../../../packages/core-lib/src/pack-host.mjs';
import { compareVersions } from '../../../packages/core-lib/src/version.mjs';
import { assembleRelease, isFragmentPath } from './changelog-fragments.mjs';

const YAML = createRequire(new URL('../../../packages/core-lib/package.json', import.meta.url))('yaml');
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
  const prior = rows.map(row => JSON.parse(row.trim().slice(0, -1))[0]).filter(v => compareVersions(v, version) < 0);
  const table = [...prior, version, version.replace(/\.0$/, '.99'), next]
    .map(v => `    ["${v}", ${compareVersions(v, version) >= 0 && v !== next}],`).join('\n');
  // Old core builds must still exercise contribution loading. Test their real exclusion
  // above, then use the target version for the positive gate on those legs only.
  let updated = once(text.replace(rows.join('\n'), table),
    /^const (?:coreVersion|actualCore) = JSON\.parse\(fs\.readFileSync\(path\.join\(CORE, "package\.json"\), "utf8"\)\)\.version;(\nconst coreVersion = .*;)?$/gm,
    `const actualCore = JSON.parse(fs.readFileSync(path.join(CORE, "package.json"), "utf8")).version;
const coreVersion = ["0.60.0", "0.61.0"].includes(actualCore) ? "${version}" : actualCore;`);
  if (updated.includes('const stopped = stop(CORE);') && !updated.includes('held widget')) {
    updated = once(updated, /  const stopped = stop\(CORE\);\n  if \(process.platform === "win32"\) \{/g,
      `  const stopped = stop(CORE);
  if (actualCore !== coreVersion) {
    check("held widget does not run stop.ps1", stopped.ran.length === 0, JSON.stringify(stopped));
  } else if (process.platform === "win32") {`);
  }
  if (updated.includes('commands.resolvePackCommand') && !updated.includes('held command')) {
    updated = once(updated, /^    check\("core resolves dodd wt.*$/gm,
      `    if (actualCore !== coreVersion) check("held command", !r.ok && r.code === "off", JSON.stringify(r));
    else ${updated.match(/^    check\("core resolves dodd wt.*$/m)?.[0].trim()}`);
  }
  return updated;
}

export async function bump({ id, target, candidate, date, paths, read }) {
  const [major, minor] = target.split('.').map(Number);
  const next = `${major}.${minor + 1}.0`;
  const range = `>=${target} <${next}`;
  const yaml = await read('dodd.pack.yaml');
  const current = manifest(yaml, id);
  const pkg = await read('package.json');
  const [a, b, c] = current.version.split('.').map(Number);
  const version = `${a}.${b}.${c + 1}`;
  requireThat(JSON.parse(pkg).version === current.version && versionPattern.test(version), 'package version mismatch');
  const old = /^>=(\d+\.\d+\.0) <(\d+\.\d+\.0)$/.exec(current.host.core);
  requireThat(old && (old[2] === target || current.host.core === range), 'review non-adjacent host range');
  requireThat(paths.has(caller), 'activate pinned pack pilot first');
  const pinned = pin(await read(caller), candidate);
  const files = {
    [caller]: pinned.text,
    'package.json': once(pkg, /^  "version": "[0-9.]+",$/gm, `  "version": "${version}",`),
    'dodd.pack.yaml': once(once(yaml, /^version: [0-9.]+$/gm, 'version: ' + version),
      /^  core: ">=[0-9.]+ <[0-9.]+"$/gm, `  core: "${range}"`),
  };
  // These two historical notes describe the former two-minor exception.
  files['dodd.pack.yaml'] = files['dodd.pack.yaml']
    .replace(/# The core's shim runs .*?\n# Tested on core 0\.60\.0 and on a core 0\.61 development build\.\n/s,
      '# Agent sync imports core internals. Recheck them on every minor.\n')
    .replace(/# The MCP tools need the core's tool dispatcher and grants\..*\n# the upper bound stays below 0\.62 .*\n/,
      '# Worktrees uses core internals, including the tool dispatcher and grants.\n');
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
  const summary = `Support Dodd ${major}.${minor}.x — host.core is ${range}. Earlier cores keep their previous compatible release.`;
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
