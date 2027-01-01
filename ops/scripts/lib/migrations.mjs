// Workspace migrations: the runner behind migrate.mjs, upgrade.mjs and doctor.mjs.
// docs/shipping.md ("Workspace migrations") has the rules for writing one.
//
// A migration is <core>/migrations/NNNN-<slug>.mjs and exports:
//   id        its file name without .mjs ("0021-config-key")
//   title     one line
//   consent   true when it changes something outside the workspace, or needs a
//             person to read a dry run first: it never runs on its own
//   detect(ctx)  read-only. { needed: false } when the workspace already has the
//             change (whoever made it), { needed: true, plan } with what apply would
//             do, or { manual } with what a person has to decide
//   apply(ctx)   makes the change; returns { changed: [paths] }. Must be idempotent:
//             detect() is asked again afterwards and must say not needed
//
// detect() is the truth, so a workspace changed by hand (or by an old update
// package) needs nothing. <state>/migrations.json records what this runner
// applied or was told to skip; it is written only when one of those happens.
//
// Every --apply is one run (lib/migration-runs.mjs): each write through the context
// (writeDoc, writeFile, remove, move, mkdir) is journaled write-ahead, and a run that
// fails is reverted. From JOURNALED_FROM on, an automatic migration writes only through
// the context, and detect() also returns `writes: [{ op, path }]` (`to` for a move); any
// other write fails the migration (`undeclared-write`).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from '../../../packages/core-lib/src/child-process.mjs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { configFileOf, stateDirOf } from './legacy-names.mjs';
import { finishRun, journal, readRun, revertRun, startRun } from './migration-runs.mjs';

const RECORD = 'migrations.json';
/** The first migration number that must write only through the context and declare its writes. */
export const JOURNALED_FROM = 18;
const journaledId = (id) => Number(id.slice(0, 4)) >= JOURNALED_FROM;

/** The `yaml` package, from the core's own dependencies (ops/scripts has none). */
export function yamlLib(core) {
  return createRequire(path.join(core, 'packages', 'job-config', 'package.json'))('yaml');
}

/**
 * Every migration in <core>/migrations (or `dir`, a test's fixture folder), in id order. An empty or
 * missing folder is an empty chain: nothing is pending.
 */
export async function loadMigrations(core, dir = path.join(core, 'migrations')) {
  if (!fs.existsSync(dir)) return [];
  const files = fs.readdirSync(dir).filter((f) => /^\d{4}-[a-z0-9-]+\.mjs$/.test(f)).sort();
  const out = [];
  for (const f of files) {
    const mod = await import(pathToFileURL(path.join(dir, f)).href);
    const id = f.slice(0, -4);
    if (mod.id !== id) throw new Error(`${path.basename(dir)}/${f} exports id '${mod.id}', expected '${id}'`);
    if (typeof mod.detect !== 'function' || typeof mod.apply !== 'function') throw new Error(`${path.basename(dir)}/${f} must export detect() and apply()`);
    out.push({ id, title: mod.title || id, consent: !!mod.consent, detect: mod.detect, apply: mod.apply });
  }
  return out;
}

/**
 * What a migration sees. Paths that a migration may move (the state folder, the
 * config file) are functions, asked again each time, never cached.
 */
export function makeContext({ ws, core, home = os.homedir(), allowRunning = false, stamp = new Date().toISOString().replace(/[:.]/g, '-'), fault }) {
  const yaml = yamlLib(core);
  // A write outside applyRun (a direct apply() call) is journaled too, in an implicit run: no
  // migration write escapes the journal. Such a run has no end, so it is recorded as applied.
  const journaled = () => {
    if (ctx.ops) return ctx.ops;
    ctx.implicitRun ??= Object.assign(startRun({ ws, stateDir: ctx.stateDir, core: null }), { implicit: true });
    ctx.implicitRun.record.state = 'applied';
    return journal(ctx.implicitRun, ctx.current ?? 'direct', { fault: ctx.fault });
  };
  const ctx = {
    ws,
    core,
    home,
    allowRunning,
    yaml,
    fault,
    current: null,
    run: null, // the run being applied (lib/migration-runs.mjs)
    ops: null, // its journaled operations for ctx.current
    writeFile: (file, data) => journaled().writeFile(file, data),
    remove: (file) => journaled().remove(file),
    move: (from, to) => journaled().move(from, to),
    mkdir: (dir) => journaled().mkdir(dir),
    configFile: () => configFileOf(ws),
    stateDir: () => stateDirOf(ws),
    exists: (p) => fs.existsSync(p),
    rel: (p) => path.relative(ws, p).split(path.sep).join('/'),
    /** Copy a workspace file into <state>/migrations/backups/<run>/<id>/ before changing it. */
    backup(file) {
      if (!fs.existsSync(file)) return;
      const rel = path.relative(ws, file);
      const to = path.join(ctx.stateDir(), 'migrations', 'backups', stamp, ctx.current || 'misc', rel.startsWith('..') ? path.basename(file) : rel);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(file, to);
    },
    readDoc: (file) => yaml.parseDocument(fs.readFileSync(file, 'utf8')),
    /** Write a YAML document back with comments and order kept (the same options as Pulse's writes). */
    writeDoc(file, doc) {
      ctx.backup(file);
      ctx.writeFile(file, doc.toString({ lineWidth: 0, flowCollectionPadding: false }));
    },
    /** Run another core script (node <core>/ops/scripts/<name> ...args), output shown. Returns its exit code. */
    runScript(name, args) {
      return spawnSync(process.execPath, [path.join(core, 'ops', 'scripts', name), ...args], { stdio: 'inherit' }).status;
    },
  };
  return ctx;
}

export function readRecord(ws) {
  try {
    const r = JSON.parse(fs.readFileSync(path.join(stateDirOf(ws), RECORD), 'utf8'));
    return { applied: r.applied || {}, skipped: r.skipped || {} };
  } catch {
    return { applied: {}, skipped: {} };
  }
}

function writeRecord(ws, rec) {
  const dir = stateDirOf(ws);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, RECORD), JSON.stringify(rec, null, 2) + '\n');
}

/**
 * Each migration's state for this workspace:
 *   done     nothing to do (applied here, made by hand, or never relevant)
 *   pending  needed, runs with migrate.mjs --apply
 *   consent  needed, runs only when named: migrate.mjs --apply <id>
 *   manual   needs a person's decision (see detail)
 *   skipped  needed, but declined with --skip
 *   error    detect() threw
 */
export async function migrationStatus(ctx, migrations) {
  const rec = readRecord(ctx.ws);
  const rows = [];
  for (const m of migrations) {
    let d;
    try {
      ctx.current = m.id;
      d = await m.detect(ctx);
    } catch (e) {
      rows.push({ id: m.id, title: m.title, consent: m.consent, state: 'error', detail: e.message });
      continue;
    } finally {
      ctx.current = null;
    }
    let state = 'done';
    let detail = d.note || (rec.applied[m.id] ? `applied ${rec.applied[m.id].at.slice(0, 10)}` : '');
    if (d.manual) {
      state = rec.skipped[m.id] ? 'skipped' : 'manual';
      detail = d.manual;
    } else if (d.needed) {
      state = rec.skipped[m.id] ? 'skipped' : m.consent ? 'consent' : 'pending';
      detail = d.plan || '';
    }
    rows.push({ id: m.id, title: m.title, consent: m.consent, state, detail, writes: d.needed ? d.writes ?? null : null });
  }
  return rows;
}

/** The writes a migration from JOURNALED_FROM on declares for this workspace; null for an older one. */
async function declaredWrites(ctx, m) {
  if (!journaledId(m.id)) return null;
  const d = await m.detect(ctx);
  if (d.needed && !Array.isArray(d.writes)) throw Object.assign(new Error(`${m.id} is numbered from ${JOURNALED_FROM} on but its detect() declares no writes`), { code: 'writes-undeclared' });
  return d.writes ?? [];
}

/** Apply one migration inside ctx.run, check it took, and record it with the run id. Throws when it fails. */
export async function applyMigration(ctx, m, coreVersion) {
  if (!ctx.run) throw new Error('applyMigration needs a run: use applyRun');
  ctx.current = m.id;
  try {
    ctx.ops = journal(ctx.run, m.id, { declared: await declaredWrites(ctx, m), fault: ctx.fault });
    const res = (await m.apply(ctx)) || {};
    const again = await m.detect(ctx);
    if (again.needed || again.manual) throw new Error(`${m.id} ran, but it is still needed: ${again.plan || again.manual}`);
    // The state folder may have moved (the rename), so the record is resolved now.
    const rec = readRecord(ctx.ws);
    rec.applied[m.id] = { at: new Date().toISOString(), core: coreVersion, run: ctx.run.record.run, changed: res.changed || [] };
    delete rec.skipped[m.id];
    writeRecord(ctx.ws, rec);
    return res;
  } finally {
    ctx.current = null;
    ctx.ops = null;
  }
}

/**
 * Apply migrations as one run. On the first failure the whole run is reverted (its records
 * removed from migrations.json) and nothing after it runs. Returns { ok, run, results, failed?,
 * error?, revert? } where results is [{ id, changed }].
 */
export async function applyRun(ctx, list, { coreVersion, txn = null } = {}) {
  ctx.run = startRun({ ws: ctx.ws, stateDir: ctx.stateDir, core: coreVersion, txn });
  const results = [];
  try {
    for (const m of list) results.push({ id: m.id, changed: (await applyMigration(ctx, m, coreVersion)).changed || [] });
    finishRun(ctx.run, 'applied');
    return { ok: true, run: ctx.run.record.run, results };
  } catch (e) {
    const failed = list[results.length]?.id;
    finishRun(ctx.run, 'applying'); // on disk even when it failed before its first entry
    return { ok: false, run: ctx.run.record.run, results, failed, error: e, revert: revertMigrationRun(ctx.ws, ctx.run.record.run, ctx.stateDir()) };
  } finally {
    ctx.run = null;
  }
}

/**
 * Revert a run (5.4). Each migration whose every entry was undone is removed from
 * migrations.json, so it is pending again. Returns { state: 'reverted' | 'partial', conflicts, migrations }.
 */
export function revertMigrationRun(ws, id, stateDir = stateDirOf(ws)) {
  const { dir } = readRun(stateDir, id);
  const r = revertRun(ws, dir);
  const rec = readRecord(ws);
  // A full revert makes every migration of the run pending again; a partial one only those fully undone.
  for (const [m, a] of Object.entries(rec.applied)) if (a.run === id && (!r.conflicts.length || r.migrations.includes(m))) delete rec.applied[m];
  writeRecord(ws, rec);
  return r;
}

/** Record a migration as declined, so status and doctor stop asking. */
export function skipMigration(ws, id, why = '') {
  const rec = readRecord(ws);
  rec.skipped[id] = { at: new Date().toISOString(), why };
  writeRecord(ws, rec);
}

/** Mission folders (names only) under content/missions. */
export function missionFolders(ws) {
  const dir = path.join(ws, 'content', 'missions');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
}
