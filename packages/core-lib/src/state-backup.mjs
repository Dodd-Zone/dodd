// Private backup and restore of a workspace's .dodd/ state folder (v0.50 package 2.2).
//
// Git carries the workspace's tracked content; this carries what Git must not:
// pending items, receipts, before-images, run history and pack state. Each file
// is classified by the layout map's directory rules (state-layout.mjs), not by a
// fixed list, so a new file inside a private folder is carried without a change
// here. `never` locations (caches, locks, presence) and the side files of every
// SQLite database (-wal, -shm, -journal) are skipped. Unknown paths are carried
// and listed so they are preserved for review.
//
// A backup is a folder: manifest.json (schema, sha256 and size per file) and
// state/<path>. It is written beside its final name and renamed into place last,
// so an interrupted backup never looks complete. Restore verifies the whole
// backup before writing, refuses a target that already holds private state
// (unless merging), never overwrites a file that differs or writes through a
// link, writes each file atomically, and leaves a marker until every file
// verifies, so an interrupted restore is reported and a rerun finishes it.
// The manifest is not signed: verify proves a backup matches its own manifest.
//
// Plain ESM with hand-written types (state-backup.d.mts) so ops scripts and
// Doctor can import it under bare node.

import { spawnSync } from "./child-process.mjs";
import { windowsPowerShell } from "./program-paths.mjs";
import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync, closeSync, copyFileSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync,
  readFileSync, readSync, readdirSync, realpathSync, renameSync, rmSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { STATE_LAYOUT, PACK_STATE_POLICY, classifyStatePath } from "./state-layout.mjs";
import { writeWhole } from "./write-whole.mjs";

export const BACKUP_SCHEMA = "dodd.state-backup/1";
export const RESTORE_MARKER = "restore-incomplete.json";
const MANIFEST = "manifest.json";
const DATA = "state";
const DB_FILE = /\.(db|sqlite3?)$/i;
const SIDE = /^(.*)-(wal|shm|journal)$/i;
const SIDE_SUFFIXES = ["-wal", "-shm", "-journal"];
const RESERVED = /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i;
// Temp files of an interrupted atomic write: core's writeFileAtomic (<file>.<pid>.<ms>.tmp)
// and this module's (<file>.<pid>.<8 hex>.tmp; a restore uses its backup id's first 8).
const TEMP = /\.\d+\.(?:\d{10,}|[0-9a-f]{8})\.tmp$/;
const restoreTemp = (tag) => new RegExp(`\\.\\d+\\.${tag}\\.tmp$`);
export const BACKUP_RECORD = "state-backup.json";
const PARTIAL_MARKER = "partial.json";
// A folder holding its own state root or workspace config is a nested workspace copy.
const NESTED_DIRS = new Set([".dodd", ".jarvis"]);
const NESTED_FILES = new Set(["dodd.config.yaml", "jarvis.config.yaml"]);
const POSIX = process.platform !== "win32";

const sha = (buf) => createHash("sha256").update(buf).digest("hex");
const lst = (p) => { try { return lstatSync(p); } catch { return null; } };
const abs = (root, rel) => join(root, ...rel.split("/"));

/** A path segment every supported platform can create and read back under the same name. */
export function portableSegment(s) {
  return typeof s === "string" && s !== "" && s !== "." && s !== ".." && !/[. ]$/.test(s)
    && Buffer.byteLength(s) <= 255 && !RESERVED.test(s) && !/[<>:"|?*\\/\u0000-\u001f]/.test(s);
}

function safeRel(rel) {
  if (typeof rel !== "string" || !rel) return false;
  const segs = rel.split("/");
  return segs.every(portableSegment) && !(segs.length === 1 && segs[0].toLowerCase() === RESTORE_MARKER);
}

function isSqlite(file) {
  let fd;
  try {
    fd = openSync(file, "r");
    const head = Buffer.alloc(16);
    return readSync(fd, head, 0, 16, 0) === 16 && head.toString("latin1") === "SQLite format 3\0";
  } catch { return false; } finally { if (fd !== undefined) closeSync(fd); }
}

/** The real path of p, resolving links in the part of it that exists. */
function real(p) {
  let cur = resolve(p);
  const rest = [];
  for (;;) {
    try { return join(realpathSync.native(cur), ...rest.reverse()); } catch {
      const up = dirname(cur);
      if (up === cur) return resolve(p);
      rest.push(basename(cur));
      cur = up;
    }
  }
}

function within(child, parent) {
  const norm = (x) => (POSIX ? x : x.toLowerCase());
  const rel = relative(norm(real(parent)), norm(real(child)));
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

/** Every file below a folder, "/" separated and sorted; links and other types are returned separately. */
function walk(root) {
  const files = [], links = [];
  const visit = (dir, rel) => {
    let names;
    try { names = readdirSync(dir); } catch { return; }
    for (const n of names.sort()) {
      const r = rel ? `${rel}/${n}` : n, p = join(dir, n), st = lst(p);
      if (!st) continue;
      if (st.isSymbolicLink() || (!st.isFile() && !st.isDirectory())) links.push(r);
      else if (st.isDirectory()) visit(p, r);
      else files.push({ path: r, bytes: st.size });
    }
  };
  visit(root, "");
  return { files, links };
}

/** The backup rule for one state path, from the layout map. */
export function backupRuleOf(rel) {
  const c = classifyStatePath(rel);
  if (c.status === "pack") return { carry: true, restore: true, status: "pack", layout: PACK_STATE_POLICY.pattern, backup: PACK_STATE_POLICY.backup, sensitivity: PACK_STATE_POLICY.sensitivity };
  if (!c.entry) return { carry: true, restore: false, status: c.status, backup: "preserve" };
  const e = c.entry;
  return { carry: e.backup !== "never", restore: e.restore, status: c.status, layout: e.path, backup: e.backup, sensitivity: e.sensitivity };
}

/**
 * Read-only: what a backup of this state folder would carry and skip. Reads
 * names, types and sizes, and the 16-byte header of database-named files.
 */
export function planStateBackup(stateDir, { optional = true } = {}) {
  const root = resolve(stateDir);
  const plan = { present: !!lst(root)?.isDirectory(), files: [], skipped: [], unknown: [], unknownSummary: [], nested: [], links: [], unportable: [], notSqlite: [] };
  if (!plan.present) return plan;
  const { files, links } = walk(root);
  for (const l of links) {
    plan.skipped.push({ path: l, reason: "link or special file (not followed)" });
    if (backupRuleOf(l).restore) plan.links.push(l);
  }
  const sqlite = new Set(files.filter((f) => DB_FILE.test(f.path) && isSqlite(abs(root, f.path))).map((f) => f.path));
  for (const f of files) {
    if (TEMP.test(f.path)) { plan.skipped.push({ path: f.path, reason: "temp file from an interrupted write" }); continue; }
    const side = SIDE.exec(f.path);
    if (side && sqlite.has(side[1])) { plan.skipped.push({ path: f.path, reason: "SQLite side file (the database copy carries its content)" }); continue; }
    const r = backupRuleOf(f.path);
    if (!r.carry) { plan.skipped.push({ path: f.path, reason: `backup never (${r.layout})` }); continue; }
    if (r.backup === "optional" && !optional) { plan.skipped.push({ path: f.path, reason: `optional (${r.layout})` }); continue; }
    const { carry, restore, ...rule } = r;
    const entry = { path: f.path, bytes: f.bytes, ...rule };
    if (DB_FILE.test(f.path)) { entry.sqlite = sqlite.has(f.path); if (!entry.sqlite) plan.notSqlite.push(f.path); }
    plan.files.push(entry);
    if (r.status === "unknown" || r.status === "invalid-pack") plan.unknown.push(f.path);
    if (!safeRel(f.path)) plan.unportable.push(f.path);
  }
  // Names that differ only in case collide on Windows and macOS.
  const seen = new Map();
  for (const f of plan.files) {
    const key = f.path.toLowerCase();
    if (seen.has(key)) plan.unportable.push(seen.get(key), f.path); else seen.set(key, f.path);
  }
  plan.unportable = [...new Set(plan.unportable)].sort();
  // Nested workspace copies, in an unknown folder or a known one (backups/,
  // migrations/): the folder holding a .dodd/, .jarvis/ or dodd.config.yaml.
  // The outermost such folder counts once.
  const roots = new Set();
  for (const f of plan.files) {
    const segs = f.path.split("/");
    const i = segs.findIndex((x, k) => k < segs.length - 1 && NESTED_DIRS.has(x));
    if (i >= 0) roots.add(i === 0 ? segs[0] : segs.slice(0, i).join("/"));
    else if (segs.length > 1 && NESTED_FILES.has(segs[segs.length - 1])) roots.add(segs.slice(0, -1).join("/"));
  }
  const byLength = [...roots].sort((a, b) => a.length - b.length);
  plan.nestedCopies = byLength.filter((r, k) => !byLength.slice(0, k).some((o) => r.startsWith(`${o}/`))).sort()
    .map((folder) => summarize(folder, plan.files.filter((x) => x.path.startsWith(`${folder}/`))));
  plan.nested = plan.nestedCopies.map((c) => c.folder);
  plan.unknownSummary = unknownSummary(plan.files);
  return plan;
}

const summarize = (folder, list) => ({ folder, files: list.length, bytes: list.reduce((n, x) => n + x.bytes, 0) });

/** Carried unknown paths by top-level folder, with counts and sizes. */
function unknownSummary(files) {
  const tops = new Map();
  for (const f of files) {
    if (f.status !== "unknown" && f.status !== "invalid-pack") continue;
    const top = f.path.split("/")[0];
    tops.set(top, [...(tops.get(top) ?? []), f]);
  }
  return [...tops.keys()].sort().map((t) => summarize(t, tops.get(t)));
}

const pidAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };

/**
 * When a process started, as an opaque string that is the same for the life of that
 * process and differs once the pid is reused; null when it cannot be read. Linux
 * reads /proc, Windows asks PowerShell (hidden), macOS asks ps.
 */
export function processStart(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  try {
    if (process.platform === "linux") {
      const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
      return `proc:${stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19]}`;
    }
    const r = process.platform === "win32"
      ? spawnSync(windowsPowerShell(), ["-NoProfile", "-NonInteractive", "-Command", `(Get-Process -Id ${pid} -ErrorAction Stop).StartTime.ToUniversalTime().ToString('o')`], { encoding: "utf8", windowsHide: true, timeout: 15000 })
      : spawnSync("ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8", timeout: 5000 });
    const out = (r.stdout ?? "").trim();
    return r.status === 0 && out ? out : null;
  } catch { return null; }
}
let ownStart;
const ownProcessStart = () => (ownStart === undefined ? (ownStart = processStart(process.pid)) : ownStart);

/** "running" (the creating process is alive and is the same one), "ended", or "unknown" (alive, identity unconfirmable). */
function creatorState(p) {
  if (!pidAlive(p.pid)) return "ended";
  if (typeof p.pidStart !== "string") return "unknown";
  const now = processStart(p.pid);
  if (now === null) return "unknown";
  return now === p.pidStart ? "running" : "ended";
}

/** The create record: the partial folders creates left behind, and the last finished backup. */
function readRecord(root) {
  let rec = {};
  try { rec = JSON.parse(readFileSync(join(root, BACKUP_RECORD), "utf8")); } catch { /* none yet */ }
  const ok = (p) => p && typeof p.path === "string" && Number.isInteger(p.pid) && typeof p.startedAt === "string";
  return { partials: Array.isArray(rec.partials) ? rec.partials.filter(ok) : [], last: rec.last };
}
const writeRecord = (root, rec) => writeAtomic(join(root, BACKUP_RECORD), `${JSON.stringify({ schema: "dodd.state-backup-record/1", ...rec })}\n`);

/** A recorded partial folder that wrote its own marker and whose process has ended. */
function abandonedPartial(p) {
  const st = lst(p.path);
  if (!st?.isDirectory() || st.isSymbolicLink() || creatorState(p) !== "ended") return false;
  try {
    const m = JSON.parse(readFileSync(join(p.path, PARTIAL_MARKER), "utf8"));
    return m.path === p.path && m.pid === p.pid && m.startedAt === p.startedAt && m.pidStart === p.pidStart;
  } catch { return false; }
}

const RETRYABLE = new Set(["EPERM", "EBUSY", "EACCES"]);
function writeAtomic(file, data, mode = 0o600, beforeRename, tag = randomBytes(4).toString("hex")) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${tag}.tmp`;
  const fd = openSync(tmp, "wx", mode);
  let whole = false;
  try { writeWhole(fd, data); fsyncSync(fd); whole = true; } finally {
    closeSync(fd);
    if (!whole) rmSync(tmp, { force: true });
  }
  beforeRename?.();
  for (let attempt = 0; ; attempt++) {
    try { renameSync(tmp, file); return; } catch (e) {
      if (!RETRYABLE.has(e.code) || attempt >= 8) { rmSync(tmp, { force: true }); throw e; }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25 * (attempt + 1));
    }
  }
}

/**
 * Copy the state folder into a new backup folder `dest`: it must not exist and
 * must be outside the workspace (the state folder's parent). `backupDb(src,
 * dest)` copies a SQLite database consistently while it is open; without it a
 * database is copied as a file, which fails when it has write-ahead data. Fails
 * before writing anything when a link stands in for a folder a restore needs
 * (unless allowLinks) or a name is not portable.
 */
export async function createStateBackup(stateDir, dest, { backupDb, optional = true, allowLinks = false, nested = "refuse", now = () => new Date() } = {}) {
  const root = resolve(stateDir), out = resolve(dest);
  if (within(out, dirname(root))) throw new Error("The backup folder must be outside the workspace: content auto-commit could commit private state.");
  if (existsSync(out)) throw new Error("The backup folder already exists; name a new one.");
  if (lst(root)?.isSymbolicLink()) throw new Error("The state folder is a link or junction: back up the real folder it points to.");
  // A restore that was interrupted leaves some locations missing: a backup now would verify yet lack them.
  if (lst(join(root, RESTORE_MARKER))) throw new Error(`A restore into this state folder is incomplete (${RESTORE_MARKER} is present), so a backup now would be missing state. Rerun the restore to finish it, or give it up with abandon-restore, then back up.`);
  const plan = planStateBackup(root, { optional });
  if (!plan.present) throw new Error("There is no state folder to back up.");
  if (plan.links.length && !allowLinks) throw new Error(`A link or junction stands in for state a restore needs, so its contents would be missing: ${plan.links.join(", ")}. Replace it with a real folder, or pass --allow-links to back up without it.`);
  if (plan.unportable.length) throw new Error(`File names that cannot be restored on every platform (reserved, too long, or differing only in case): ${plan.unportable.join(", ")}. Rename them first.`);
  const pendingWal = backupDb ? [] : plan.files.filter((f) => f.sqlite).flatMap((f) => ["-wal", "-journal"].map((s) => f.path + s)).filter((p) => (lst(abs(root, p))?.size ?? 0) > 0);
  if (pendingWal.length) throw new Error(`No SQLite driver to copy databases safely, and these hold data not yet in their database: ${pendingWal.join(", ")}. Stop the writers so SQLite checkpoints, or run from a core with its dependencies installed.`);
  const copies = plan.nestedCopies;
  if (copies.length && nested !== "include" && nested !== "exclude") throw new Error(`Nested workspace copies in the state folder (a folder holding a .dodd/, .jarvis/ or dodd.config.yaml): ${copies.map((t) => `${t.folder}/ (${t.files} files, ${t.bytes} bytes)`).join(", ")}. Choose --include-nested-copies to carry them or --exclude-nested-copies to leave them out.`);
  const excluded = nested === "exclude" ? copies : [];
  if (excluded.length) {
    const inNested = (p) => excluded.some((t) => p.startsWith(`${t.folder}/`));
    plan.files = plan.files.filter((f) => !inNested(f.path));
    for (const t of excluded) plan.skipped.push({ path: `${t.folder}/`, reason: `nested workspace copy left out (${t.files} files, ${t.bytes} bytes)` });
  }
  // Partial folders earlier creates recorded and left: removed only when the folder
  // still holds the marker it wrote, its process has ended and it has no links.
  const rec = readRecord(root), cleaned = [], keep = [];
  for (const p of rec.partials) {
    if (!lst(p.path)) continue;
    if (abandonedPartial(p) && walk(p.path).links.length === 0) { rmSync(p.path, { recursive: true, force: true }); cleaned.push(p.path); } else keep.push(p);
  }
  const tmp = `${out}.partial-${process.pid}-${randomBytes(4).toString("hex")}`;
  const mine = { path: tmp, dest: out, pid: process.pid, pidStart: ownProcessStart(), startedAt: now().toISOString() };
  writeRecord(root, { partials: [...keep, mine], last: rec.last });
  const forget = (extra) => { const r = readRecord(root); writeRecord(root, { partials: r.partials.filter((p) => p.path !== tmp), last: extra ?? r.last }); };
  const files = [];
  try {
    mkdirSync(join(tmp, DATA), { recursive: true });
    writeAtomic(join(tmp, PARTIAL_MARKER), JSON.stringify(mine));
    if (POSIX) chmodSync(tmp, 0o700);
    for (const f of plan.files) {
      const to = abs(join(tmp, DATA), f.path);
      mkdirSync(dirname(to), { recursive: true });
      const online = !!backupDb && f.sqlite === true;
      if (online) await backupDb(abs(root, f.path), to); else copyFileSync(abs(root, f.path), to);
      if (POSIX) chmodSync(to, 0o600);
      const buf = readFileSync(to);
      files.push({ ...f, bytes: buf.length, sha256: sha(buf), ...(online ? { method: "sqlite-online-backup" } : {}) });
    }
    const manifest = { schema: BACKUP_SCHEMA, createdAt: now().toISOString(), root: basename(root), optional, files, skipped: plan.skipped };
    writeAtomic(join(tmp, MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`);
    // Never publish a backup that verify would reject.
    const check = verifyStateBackup(tmp);
    if (!check.ok) throw new Error(`The new backup does not verify, so it was not kept: ${check.problems.join("; ")}`);
    rmSync(join(tmp, PARTIAL_MARKER));
    renameSync(tmp, out);
  } catch (e) {
    rmSync(tmp, { recursive: true, force: true }); // our own copy: plain files, no links
    forget();
    throw e;
  }
  forget({ dest: out, finishedAt: now().toISOString(), files: files.length });
  const carried = new Set(files.map((x) => x.path));
  return { dest: out, files: files.length, bytes: files.reduce((n, x) => n + x.bytes, 0), skipped: plan.skipped.length,
    unknown: plan.unknown.filter((p) => carried.has(p)), unknownSummary: unknownSummary(files), excluded, included: nested === "include" ? copies : [],
    links: plan.links, notSqlite: plan.notSqlite, cleaned };
}

/**
 * Check a backup folder against its manifest: every path portable and unique
 * (ignoring case), every file present and unchanged, nothing extra. Read-only.
 * The manifest is not signed, so this proves only self-consistency.
 */
export function verifyStateBackup(dest) {
  let raw, m;
  try { raw = readFileSync(join(dest, MANIFEST)); m = JSON.parse(raw.toString("utf8")); } catch {
    return { ok: false, problems: ["manifest.json is missing or unreadable"], notes: [], files: [] };
  }
  if (m?.schema !== BACKUP_SCHEMA || !Array.isArray(m.files)) return { ok: false, problems: [`not a ${BACKUP_SCHEMA} backup`], notes: [], files: [] };
  const problems = [], listed = new Set(), folded = new Set();
  for (const f of m.files) {
    const key = typeof f?.path === "string" ? f.path.toLowerCase() : "";
    if (!safeRel(f?.path) || folded.has(key)) { problems.push(`unsafe or repeated path ${JSON.stringify(f?.path)}`); continue; }
    listed.add(f.path); folded.add(key);
    let buf;
    try { buf = readFileSync(abs(join(dest, DATA), f.path)); } catch { problems.push(`missing: ${f.path}`); continue; }
    if (buf.length !== f.bytes || sha(buf) !== f.sha256) problems.push(`changed: ${f.path}`);
  }
  // Opening a database in the backup leaves its -wal/-shm beside it. Restore copies
  // only the database file (checked above), so these are noted, not problems.
  const dbs = new Set(m.files.filter((f) => f?.sqlite === true).map((f) => f.path));
  const notes = [];
  const { files, links } = walk(join(dest, DATA));
  for (const f of files.map((x) => x.path)) {
    if (listed.has(f)) continue;
    const side = SIDE.exec(f);
    if (side && dbs.has(side[1])) notes.push(`ignored SQLite side file (not restored): ${f}`);
    else problems.push(`not in the manifest: ${f}`);
  }
  for (const l of links) if (!listed.has(l)) problems.push(`not in the manifest: ${l}`);
  return { ok: problems.length === 0, problems, notes, files: problems.length ? [] : m.files, id: sha(raw) };
}

function matches(file, f) {
  const st = lst(file);
  return !!st?.isFile() && st.size === f.bytes && sha(readFileSync(file)) === f.sha256;
}

/** "link" when a folder on the way to rel is a link or junction, "file" when it is a file, else null. */
function blockedBy(root, rel) {
  const segs = rel.split("/");
  for (let i = 1; i < segs.length; i++) {
    const st = lst(abs(root, segs.slice(0, i).join("/")));
    if (!st) return null;
    if (st.isSymbolicLink()) return "link";
    if (!st.isDirectory()) return "file";
  }
  return null;
}

/**
 * Restore a verified backup into a state folder. Nothing is written when the
 * backup fails verification, when the target already holds private state and
 * `merge` is not set, when an existing file differs from the backup, or when a
 * path runs through a link. A merge adds only the backup's missing files. A file
 * that already matches is left alone, so a rerun after an interruption only
 * writes what is missing. `afterFile(n, path)` is a test hook.
 */
export function restoreState(dest, stateDir, { merge = false, countRows, afterFile, beforeRename, rename = renameSync } = {}) {
  const res = (ok, extra) => ({ ok, restored: 0, already: 0, replaced: [], cleaned: 0, conflicts: [], links: [], problems: [], ...extra });
  const v = verifyStateBackup(dest);
  if (!v.ok) return res(false, { reason: "invalid-backup", problems: v.problems });
  const root = resolve(stateDir), marker = join(root, RESTORE_MARKER);
  if (lst(root)?.isSymbolicLink()) return res(false, { reason: "conflicts", links: ["."], problems: ["the state folder itself is a link or junction: restore does not write through links"] });
  let prior = null;
  if (existsSync(marker)) {
    try { prior = JSON.parse(readFileSync(marker, "utf8")); } catch { prior = {}; }
    if (prior.backup !== v.id) return res(false, { reason: "other-restore-incomplete", problems: [`${RESTORE_MARKER} names a different backup: finish that restore first`] });
  }
  if (!prior && !merge) {
    const s = recoveryStatus(root, { countRows });
    if (s.state !== "absent") return res(false, { reason: "target-not-empty", problems: [`private state is already here (${s.present.join(", ")}); restore into an empty state folder, or pass --merge to add only the missing files`] });
  }
  const todo = [], conflicts = [], links = [], replaced = [];
  let already = 0;
  for (const f of v.files) {
    const target = abs(root, f.path);
    const via = blockedBy(root, f.path);
    const st = lst(target);
    if (via === "link" || st?.isSymbolicLink()) links.push(f.path);
    else if (via === "file") conflicts.push(f.path);
    else if (st) {
      if (matches(target, f)) already += 1;
      else if (emptyDb(target, countRows)) { replaced.push(f.path); todo.push(f); } // machine-created, no rows
      else conflicts.push(f.path);
    }
    else {
      const stale = f.sqlite ? SIDE_SUFFIXES.map((s) => f.path + s).filter((p) => lst(abs(root, p))) : [];
      if (stale.length) conflicts.push(...stale); else todo.push(f);
    }
  }
  if (conflicts.length || links.length) return res(false, { reason: "conflicts", conflicts, links, already });
  // This restore's temp files carry its backup id, so only they are ever cleaned up.
  const tag = v.id.slice(0, 8), mineTemp = restoreTemp(tag);
  // A database this restore replaces must not be open elsewhere. Windows refuses to
  // rename an open file; on macOS and Linux an open database cannot be seen here.
  const busy = [];
  for (const rel of replaced) for (const sfx of ["", ...SIDE_SUFFIXES]) {
    const p = abs(root, rel + sfx), probe = `${p}.${tag}.in-use-check`;
    if (!lst(p)) continue;
    try { rename(p, probe); } catch { busy.push(rel + sfx); continue; }
    // Put it back. Only empty machine-created databases (and their side files) are probed,
    // so if the name was taken meanwhile the probe holds nothing: remove it, not leave it.
    let back = null;
    for (let attempt = 0; attempt < 5 && !(back === undefined); attempt++) {
      try { rename(probe, p); back = undefined; } catch (e) { back = e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40); }
    }
    if (back) {
      rmSync(probe, { force: true });
      return res(false, { reason: "write-failed", already, problems: [`${rel + sfx} could not be put back after the open-file check (${back.code ?? "error"}); a process probably recreated it. Stop any running dashboard, supervisor or scheduled job, then rerun the restore.`] });
    }
  }
  if (busy.length) return res(false, { reason: "in-use", already, problems: busy.map((b) => `${b} is open in another process (a running dashboard, supervisor or scheduled job): stop it, then rerun the restore`) });
  let cleaned = 0, n = 0;
  try {
    if (todo.length && !prior) writeAtomic(marker, `${JSON.stringify({ schema: "dodd.state-restore/1", backup: v.id, files: v.files.length })}\n`, 0o600, undefined, tag);
    // A restore killed between writing a temp file and renaming it leaves the temp file.
    if (prior) {
      for (const dir of new Set(v.files.map((f) => dirname(abs(root, f.path))))) {
        let names = [];
        try { names = readdirSync(dir); } catch { continue; }
        for (const nm of names) if (mineTemp.test(nm) && lst(join(dir, nm))?.isFile()) { rmSync(join(dir, nm), { force: true }); cleaned += 1; }
      }
    }
    for (const f of todo) {
      if (replaced.includes(f.path)) for (const sfx of SIDE_SUFFIXES) rmSync(abs(root, f.path + sfx), { force: true });
      writeAtomic(abs(root, f.path), readFileSync(abs(join(dest, DATA), f.path)), 0o600, beforeRename && (() => beforeRename(n + 1, f.path)), tag);
      n += 1;
      afterFile?.(n, f.path);
    }
  } catch (e) {
    return res(false, { reason: "write-failed", restored: n, already, replaced, cleaned,
      problems: [`${e.code ?? "error"} while writing: ${e.message}. Stop any running dashboard, supervisor or scheduled job, then rerun the same restore.`] });
  }
  const bad = v.files.filter((f) => !matches(abs(root, f.path), f)).map((f) => `differs after restore: ${f.path}`);
  if (bad.length) return res(false, { reason: "verify-failed", problems: bad, restored: n, already, replaced, cleaned });
  rmSync(marker, { force: true });
  return res(true, { restored: n, already, replaced, cleaned });
}

/**
 * The explicit way out of an interrupted restore whose backup is gone: removes
 * the marker and this module's temp files. The files that restore wrote stay.
 */
export function abandonRestore(stateDir) {
  const root = resolve(stateDir), marker = join(root, RESTORE_MARKER);
  if (lst(root)?.isSymbolicLink()) return { ok: false, reason: "linked-state-folder", removedTemp: 0 };
  if (!existsSync(marker)) return { ok: false, reason: "no-incomplete-restore", removedTemp: 0 };
  let removedTemp = 0, id = "";
  try { id = String(JSON.parse(readFileSync(marker, "utf8")).backup ?? ""); } catch { /* unreadable marker: no temp files are ours */ }
  if (/^[0-9a-f]{64}$/.test(id)) {
    const mineTemp = restoreTemp(id.slice(0, 8));
    for (const f of walk(root).files) if (mineTemp.test(f.path)) { rmSync(abs(root, f.path), { force: true }); removedTemp += 1; }
  }
  rmSync(marker, { force: true });
  return { ok: true, removedTemp };
}

/** A SQLite database whose tables hold no rows (countRows is the caller's SQLite reader). */
function emptyDb(file, countRows) {
  return !!countRows && DB_FILE.test(file) && isSqlite(file) && countRows(file) === 0;
}

/**
 * Read-only recovery status of a state folder. A file counts as private state
 * when its layout rule says a restore needs it, except SQLite side files, temp
 * files and databases with no rows (machine-created when a dashboard first
 * starts; countRows is the caller's SQLite reader, and without it every
 * database counts). `absent` when nothing counts (a fresh clone or a new
 * install), `restore-incomplete` when an interrupted restore left its marker,
 * else `present`. Also reports partial backups an interrupted create left.
 */
export function recoveryStatus(stateDir, { countRows } = {}) {
  const root = resolve(stateDir);
  const found = new Set(), empties = [], packs = new Set(), dbs = [];
  const tops = new Set([...STATE_LAYOUT.filter((e) => e.restore).map((e) => e.path.split("/")[0]), PACK_STATE_POLICY.root]);
  for (const top of [...tops].sort()) {
    const st = lst(join(root, top));
    if (!st || st.isSymbolicLink()) continue;
    const list = st.isFile() ? [top] : st.isDirectory() ? walk(join(root, top)).files.map((f) => `${top}/${f.path}`) : [];
    for (const rel of list) {
      const side = SIDE.exec(rel);
      if (TEMP.test(rel) || (side && DB_FILE.test(side[1]))) continue;
      const r = backupRuleOf(rel);
      if (!r.restore) continue;
      const loc = r.status === "pack" ? `${PACK_STATE_POLICY.root}/` : r.layout;
      if (DB_FILE.test(rel)) { dbs.push({ rel, loc, pack: r.status === "pack" }); continue; }
      found.add(loc);
      if (r.status === "pack") packs.add(rel.split("/")[1]);
    }
  }
  // Databases last, and only where nothing else shows state: counting rows reads a copy.
  for (const { rel, loc, pack } of dbs) {
    if (found.has(loc) && (!pack || packs.has(rel.split("/")[1]))) continue;
    if (emptyDb(abs(root, rel), countRows)) { empties.push(rel); continue; }
    found.add(loc);
    if (pack) packs.add(rel.split("/")[1]);
  }
  const locations = [...STATE_LAYOUT.filter((e) => e.restore && !e.path.includes("*")).map((e) => e.path), `${PACK_STATE_POLICY.root}/`];
  const present = locations.filter((l) => found.has(l)), absent = locations.filter((l) => !found.has(l));
  const leftoverPartials = readRecord(root).partials.filter((p) => lst(p.path) && creatorState(p) !== "running").map((p) => p.path).sort();
  const state = existsSync(join(root, RESTORE_MARKER)) ? "restore-incomplete" : present.length ? "present" : "absent";
  return { schema: "dodd.state-recovery/1", state, present, absent, packs: [...packs].sort(), empties: empties.sort(), leftoverPartials };
}
