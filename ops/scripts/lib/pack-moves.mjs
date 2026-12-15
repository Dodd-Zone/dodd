// Which packs are not Git-backed installs in the versions layout yet (v0.52 E+F contract 3.3), for doctor.mjs.
// Each moduleRoots pack, in the versions layout only (a single checkout keeps its folders):
//   - a Git checkout at <org>/packages/<repo> that is not in versions/state.json: `dodd packs add <dir>` (case B);
//   - a folder that is not a Git checkout whose modules are a catalog pack's: `dodd packs install <id>` (case C).
// Case C is ordered as the contract asks (workspace-automation, widget, github, then the rest). A pack the
// catalog does not name is listed as unknown. Read-only: the moves are `dodd packs add` and `install`
// (ops/scripts/packs.mjs), each with its own preview and undo.

import fs from 'node:fs';
import path from 'node:path';
import { configFileOf } from './legacy-names.mjs';
import { readState, samePath, versionInfo } from './versions.mjs';
import { locatePackFolder } from '../../../packages/core-lib/src/pack-gate.mjs';

const ORDER = ['workspace-automation', 'widget', 'github'];
const catalog = () => JSON.parse(fs.readFileSync(new URL('../../../packages/core-lib/src/pack-catalog.json', import.meta.url), 'utf8')).packs;
const isLink = (p) => { try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; } };
const modulesOf = (dir) => { try { return fs.readdirSync(path.join(dir, 'modules'), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { return []; } };

/**
 * What the move would do: { add: [dir], install: [{ id, dir }], unknown: [dir] }, or null outside the versions layout.
 * `ctx`: { core, ws, yaml } (yaml: the `yaml` package).
 */
export function packMoves(ctx) {
  const info = versionInfo(ctx.core);
  if (!info) return null;
  const state = readState(info.root) ?? { repos: {} };
  const packages = path.join(path.dirname(info.root), 'packages');
  let roots = [];
  try { roots = ctx.yaml.parse(fs.readFileSync(configFileOf(ctx.ws), 'utf8'))?.moduleRoots ?? []; } catch { /* no config: no packs */ }
  const out = { add: [], install: [], unknown: [] };
  const seen = new Set();
  for (const r of roots.filter((x) => typeof x === 'string')) {
    const at = path.resolve(ctx.ws, r);
    const dir = locatePackFolder(at)?.dir ?? (path.basename(at) === 'modules' ? path.dirname(at) : at);
    if (seen.has(dir.toLowerCase()) || !fs.existsSync(dir)) continue;
    seen.add(dir.toLowerCase());
    if (!samePath(path.dirname(dir), packages) || isLink(dir) || state.repos[path.basename(dir)]) continue;
    if (fs.existsSync(path.join(dir, '.git'))) { out.add.push(dir); continue; }
    const mods = modulesOf(dir);
    const hit = Object.entries(catalog()).find(([, e]) => e.modules.length && e.modules.some((m) => mods.includes(m)));
    if (hit) out.install.push({ id: hit[0], dir });
    else out.unknown.push(dir);
  }
  const rank = (x) => (ORDER.includes(x.id) ? ORDER.indexOf(x.id) : ORDER.length);
  out.install.sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id));
  return out;
}

/** The `packs.mjs` steps that make every move: [['add', dir] | ['install', id]], adds first. */
export function packMoveSteps(moves) {
  return moves ? [...moves.add.map((d) => ['add', d]), ...moves.install.map((x) => ['install', x.id])] : [];
}
