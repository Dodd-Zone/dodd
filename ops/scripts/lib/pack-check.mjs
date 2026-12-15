// What this core's pack gate decides for a workspace, read only (v0.52 E+F contract 4.3):
// `packs.mjs check [--what-if <file>] --json`. The updater runs the *to*-core's copy of it twice:
// in prepare with the candidate lock and the planned release folders (--what-if), and after the
// switch with the real lock and the real module roots (V2). It never writes.
//
// --what-if <file> holds { coreVersion, lockFile, roots: { "<configured module root>": "<planned folder>" } }.
// The result is { packs: [{ id, kind, version, state, held, reasons, artifact }], launch: { ok, name, reason }, errors }.

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { configFileOf } from './legacy-names.mjs';
import { yamlLib } from './migrations.mjs';

const runtime = fileURLToPath(new URL('../../../', import.meta.url));
const key = (p) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));

export async function checkPacks({ ws, core = runtime, coreVersion = null, lockFile = null, roots = {} }) {
  const yaml = yamlLib(core);
  let cfg = {};
  try { cfg = yaml.parse(fs.readFileSync(configFileOf(ws), 'utf8')) ?? {}; } catch (e) { if (e.code !== 'ENOENT') throw new Error(`the workspace configuration cannot be read (${e.code ?? 'invalid YAML'})`); }
  const planned = new Map(Object.entries(roots).map(([from, to]) => [key(path.resolve(ws, from)), path.resolve(to)]));
  const moduleRoots = [path.join(core, 'modules'), ...(cfg.moduleRoots ?? []).filter((r) => typeof r === 'string').map((r) => {
    const resolved = path.resolve(ws, r);
    return planned.get(key(resolved)) ?? resolved;
  })];
  const modules = [];
  for (const root of moduleRoots) {
    let entries = [];
    try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) if (e.isDirectory() || e.isSymbolicLink()) modules.push({ name: e.name, root });
  }
  const gateFile = createRequire(path.join(core, 'packages/job-config/package.json')).resolve('@dodd/core-lib/pack-gate');
  const { gatePacks } = await import(pathToFileURL(gateFile).href);
  const version = coreVersion ?? JSON.parse(fs.readFileSync(path.join(core, 'package.json'), 'utf8')).version;
  const { decisions, folders, errors } = gatePacks({ workspaceRoot: ws, coreRoot: core, coreVersion: version, lockFile, modules });
  const packs = folders.filter((f) => f.kind !== 'core').map((f) => ({
    id: f.id, kind: f.kind, version: f.version ?? null, state: f.state, held: Boolean(f.held),
    reasons: (f.reasons ?? []).map((r) => r.code), artifact: f.artifact ?? null,
  })).sort((a, b) => a.id.localeCompare(b.id));

  // The launch strategy resolves when its module survives the gate and declares a launch adapter.
  let launch = { ok: true, name: 'standard', reason: null };
  const name = cfg.launch?.strategy;
  if (cfg.launch !== undefined) {
    const i = modules.findIndex((m) => m.name === name);
    const manifest = i < 0 ? null : (() => { try { return yaml.parse(fs.readFileSync(path.join(modules[i].root, name, 'dodd.module.yaml'), 'utf8')); } catch { return null; } })();
    launch = typeof name !== 'string' ? { ok: false, name: null, reason: 'launch.strategy is not a module name' }
      : i < 0 ? { ok: false, name, reason: `no module '${name}' in the module roots` }
        : decisions[i].held ? { ok: false, name, reason: `its pack '${decisions[i].folder.id}' is held (${decisions[i].reason?.code ?? 'held'})` }
          : !manifest?.launchAdapter ? { ok: false, name, reason: `module '${name}' declares no launchAdapter` }
            : { ok: true, name: `adapter/${name}`, reason: null };
  }
  return { core: version, packs, launch, errors: errors.map((e) => e.message) };
}

/** Pack ids the gate lets run: contract packs that are active, and legacy folders it does not hold. */
export const activeIds = (result) => result.packs.filter((p) => !p.held).map((p) => p.id);
