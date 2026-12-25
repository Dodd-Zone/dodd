// The layout map for a workspace's .dodd/ state folder (v0.50 package 2.2).
//
// One table says, for every location core writes under .dodd/, who owns it,
// how long it lives, how sensitive it is and whether a restore needs it. Pack
// state has one directory per pack, .dodd/packs/<id>/. The map is DATA plus
// read-only helpers: nothing here moves, creates, deletes or rewrites state, and
// the inventory never opens a file (names, types and sizes only).
//
// Plain ESM with hand-written types (state-layout.d.mts) so ops scripts under
// bare node can import it. The state root itself comes from stateDirOf()
// (legacy-names) / resolveWorkspace(); this module takes that folder as input.
//
// Field meanings (every entry has all of them):
//   path        relative to the state folder, "/" separated. "*" matches within
//               one segment. A trailing "/" marks a folder whose whole subtree
//               the entry covers; no slash means exactly that file or folder name.
//   owner       "core" or "pack:<id>" or "workspace" (written by a workspace op)
//   lifetime    durable (user work or records, lost = lost), log (append-only
//               history), rebuildable (derived, recreate from source),
//               transient (process or session lifetime), machine (bound to this
//               install, never portable)
//   sensitivity secret (credentials), private (receipts, before-images, session
//               evidence: never tracked or shared), local (machine detail, no
//               secrets: still not tracked)
//   backup      required (the private backup must carry it), optional (carry
//               when cheap), never (skip: derived, transient or machine-bound)
//   restore     true when a private restore needs it to recover pending items,
//               receipts or settings
//   note        what writes it, and any recovery rule beyond the table
//
// Legacy recognition: `legacy` entries are old locations a conversion maps
// elsewhere. They are reported with `target` and are not moved.

import { lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { trimTrailingSeparators } from "./trim-text.mjs";

const E = (path, owner, lifetime, sensitivity, backup, restore, note, extra = {}) => ({
  path, owner, lifetime, sensitivity, backup, restore, note, ...extra,
});

export const STATE_LAYOUT = Object.freeze([
  // Machine bindings and operator-side settings.
  E("machine.yaml", "core", "durable", "local", "required", true,
    "One versioned private registry: clone paths, accounts, agent homes, pack overrides (2.1). Back it up privately; restore through its shared reader."),
  E("machine.yaml.*", "core", "transient", "local", "never", false, "Lock and temp files beside the registry."),
  E("pack-grants.json", "core", "machine", "private", "never", false,
    "Task read grants bound to this install. Private backup omits authority so recovery needs a fresh grant."),
  E("project-grants.json", "core", "machine", "private", "never", false,
    "Project app grants bound to the approved app revision (docs/project-hub.md). Never backed up: recovery is a fresh grant in the project's Settings tab."),
  E("remote/tunnel-token", "pack:remote-access", "durable", "secret", "required", true,
    "A remote-access pack's tunnel credential. Retain it in the owner's private credential backup for rollback. Exclude it from previews, logs, prompts and shared artifacts."),
  E("remote/", "pack:remote-access", "durable", "local", "required", true,
    "Gateway configuration (config.json) and its local state. Stays here until the pack owns a packs/<id>/ folder."),

  // Scheduler and run history.
  E("jobs/", "core", "durable", "private", "required", true,
    "Scheduler state: run-state.db (back up with SQLite online backup or stopped writers), job overrides, per-job state, prompts, logs.", { expected: true }),
  E("jobs/*.lock", "core", "transient", "local", "never", false, "Scheduler lock files."),
  E("jobs/run-state.db-*", "core", "transient", "private", "never", false, "SQLite WAL and shared-memory files; the online backup carries their content."),
  E("jobs/logs/", "core", "log", "private", "optional", false, "Per-job logs."),
  E("jobs/scheduler.log", "core", "log", "private", "optional", false, "Scheduler log."),
  E("logs/", "core", "log", "private", "optional", false, "Per-service logs (size-capped, rotated, redacted)."),
  E("run/", "core", "transient", "local", "never", false, "Service pid and readiness files."),

  // Pending decisions, approvals and queues: private durable stores.
  E("decisions/", "core", "durable", "private", "required", true, "Question JSON, optional immutable numbered claims and acknowledgment markers; retain the complete tree.", { expected: true }),
  E("approvals/", "core", "durable", "private", "required", true, "Approval records and receipts."),
  E("feedback/", "core", "durable", "private", "required", true, "Feedback reports, one folder each: report.json and the user's picture."),
  E("questions/", "core", "durable", "private", "required", true, "Pending question state."),
  E("queues/", "core", "durable", "private", "required", true, "Pending review and work queues."),
  E("outcomes-pending/", "core", "durable", "private", "required", true, "Shareable outcomes whose tracked file could not be written yet: one private marker per intent, published again by reconcile."),
  E("knowledge-updates/", "core", "durable", "private", "required", true, "Project knowledge update proposals with before-images and receipts."),
  E("proposals/", "core", "durable", "private", "required", true, "Improvement proposal queue."),
  E("lessons/queue.json", "core", "durable", "private", "required", true, "Lesson candidate queue."),
  E("lessons/index.json", "core", "rebuildable", "local", "never", false, "Lesson index; rebuild from content/vault/lessons."),
  E("lessons/activations.json", "core", "durable", "private", "required", true, "Approved lesson activation fields, per machine. Not rebuildable: once this machine made a baseline (recorded outside the workspace), a missing file withholds every lesson until a person re-approves."),
  E("lessons/fired.jsonl", "core", "log", "private", "optional", false, "Which lessons fired."),
  E("lessons/", "core", "durable", "private", "required", true, "Lesson state: queue.json is required, index.json is rebuildable, fired.jsonl is a log. The folder is backed up whole.", { expected: true }),
  E("activation/", "core", "durable", "private", "required", true,
    "Approved revisions of workspace skills, pinned checks and project app code (state.json, objects/, requests.json; docs/activation.md). Per machine. A missing state.json pauses these kinds until the owner approves the current set."),
  E("activation/out/", "core", "rebuildable", "private", "never", false, "Approved skill copies for delivery; rebuilt from objects/ by every sync and doctor run."),
  E("activation/staging/", "core", "transient", "private", "never", false, "Copies being built; removed by collection."),
  E("tasks/", "core", "durable", "private", "required", true, "Task id and key allocation; losing it risks reused ids.", { expected: true }),
  E("triage-unfinished.json", "core", "durable", "private", "required", true, "Tasks made from a note that could not leave the inbox yet; without it, processing that note again makes them a second time."),
  E("commit-content.jsonl", "core", "log", "private", "optional", false, "Workspace auto-commit outcomes."),
  E("migrations.json", "core", "durable", "local", "required", true, "Applied-migration markers.", { expected: true }),
  E("migrations/", "core", "durable", "private", "optional", false, "Migration before-images and backups."),
  E("content-moves/", "core", "durable", "private", "optional", false, "Before-images from the content mover; a rollback source."),
  E("backups/", "core", "durable", "private", "optional", false, "Maintenance snapshots of queues."),

  E("pages/", "core", "rebuildable", "private", "never", false, "The last run of each project page that Dodd renews (docs/project-hub.md), and the page as it was while a run is under way. The next run writes them again."),

  // Session and coordination state.
  E("sessions/dismissed/", "core", "durable", "local", "required", true, "Sessions the user dismissed; without it they return as untracked."),
  E("sessions/", "core", "durable", "private", "optional", false, "Per-session checkpoint.md and facts.jsonl. Local evidence: never tracked. The folder is optional as a whole; sessions/dismissed/ is required."),
  E("presence/", "core", "transient", "local", "never", false, "One file per live session; stale files expire."),
  E("advisor/", "core", "transient", "local", "never", false, "Model-advice state per session."),
  E("activity/", "core", "log", "private", "optional", false, "Activity log."),
  E("notices/", "core", "log", "private", "optional", false, "Notices, one JSONL per month."),
  E("locks/", "core", "transient", "local", "never", false, "Cross-process locks (release, refresh, commit)."),
  // The Worktrees pack (dodd wt) owns these; the paths stay where they were, so turning the pack off and on, or rolling back, loses nothing.
  E("verify/", "pack:worktree-monitoring", "log", "private", "optional", false, "Worktree verification evidence blocks."),
  E("wt/", "pack:worktree-monitoring", "durable", "private", "optional", false, "Worktree residue and PR body drafts."),
  E("wt-ledger.jsonl", "pack:worktree-monitoring", "durable", "private", "required", true, "Worktree ledger (the undo record of wt cleanup)."),
  E("worktrees.jsonl", "pack:worktree-monitoring", "durable", "private", "required", true, "Worktree records (wt create)."),
  E("codex/", "core", "transient", "private", "never", false, "Codex hook payload samples."),

  // Install, update and serve state tied to this machine.
  E("updates/", "core", "log", "local", "never", false, "Update logs and status."),
  E("upgrades/", "core", "log", "local", "never", false, "Upgrade logs."),
  E("staging.json", "core", "machine", "local", "never", false, "Marks this folder as a staging copy."),
  E("staging-serving.json", "core", "machine", "local", "never", false, "What the staging copy is serving."),
  E("state-backup.json", "core", "machine", "local", "never", false,
    "The last state-backup create: destination, temp folder and times. Status uses it to report a partial backup an interrupted create left."),
  E("restore-incomplete.json", "core", "machine", "local", "never", false,
    "Written by state-backup restore before its first write and removed once every file verifies. Present means an interrupted restore: rerun it."),

  // Derived and scratch.
  E("cache/", "core", "rebuildable", "local", "never", false, "Rebuildable caches (inbound, ci, updates, upstream, oauth, pack-pages, scans). Pack caches here are legacy; new pack state goes to packs/<id>/."),
  E("index/", "core", "rebuildable", "local", "never", false, "Derived content index; rebuild from source."),
  E("tmp/", "core", "transient", "local", "never", false, "Scratch."),

  // State a pack may own later, recognized for conversion. Targets are proposals; nothing moves.
  E("inbound/", "core", "durable", "private", "required", true,
    "Inbound archive (rows marked Done), written by the dashboard: state, not cache. Proposed target packs/inbound/.", { legacy: true, target: "packs/inbound/" }),
]);

/** One local directory per pack. Core never reads inside; the pack owns it. */
export const PACK_STATE_POLICY = Object.freeze({
  root: "packs",
  pattern: "packs/<id>/",
  idPattern: /^[a-z0-9][a-z0-9-]{0,63}$/,
  owner: "pack",
  sensitivity: "private",
  backup: "required",
  restore: true,
  // A pack may split its own folder into derived and durable parts; core treats
  // the whole folder as the pack's and backs it up unless the pack manifest
  // (2.4) declares sub-paths it does not need.
  disable: "keep",
  rules: Object.freeze([
    "A pack writes only inside packs/<its id>/ for local state.",
    "Disabling or removing a pack never deletes its folder; the user deletes it explicitly.",
    "Portable pack settings live in the tracked project manifest; local paths and overrides live in machine.yaml; secrets stay in private credential storage.",
    "Core reports a folder whose name is not a valid pack id as invalid, not as pack state.",
  ]),
});

export function isValidPackId(id) {
  return typeof id === "string" && PACK_STATE_POLICY.idPattern.test(id);
}

/** packs/<id>/ for a state folder; throws on an invalid id (no path escape). */
export function packStatePath(stateDir, id) {
  if (!isValidPackId(id)) throw new Error(`Invalid pack id: ${JSON.stringify(id)}`);
  return `${trimTrailingSeparators(String(stateDir))}/${PACK_STATE_POLICY.root}/${id}`;
}

const compiled = STATE_LAYOUT.map((entry, index) => {
  const subtree = entry.path.endsWith("/");
  const segs = entry.path.replace(/\/$/, "").split("/");
  const res = segs.map((s) => new RegExp("^" + s.replace(/[.+^${}()|[\]\\?]/g, "\\$&").replace(/\*/g, "[^/]*") + "$"));
  return { entry, index, subtree, res, specificity: segs.length * 2 + (subtree ? 0 : 1) };
});

function toSegments(rel) {
  return String(rel).replace(/\\/g, "/").split("/").filter((s) => s && s !== ".");
}

/**
 * Classify one path relative to the state folder.
 * Returns { status, entry?, packId? }:
 *   known        covered by STATE_LAYOUT
 *   legacy       covered by a legacy entry (entry.target says where it maps)
 *   pack         inside packs/<valid id>/
 *   invalid-pack inside packs/ but the folder name is not a valid pack id,
 *                or a file directly under packs/
 *   unknown      nothing recognizes it
 */
/**
 * A lock file, wherever a store keeps it: a final name ending ".lock" or
 * ".lock.json" (jobs.lock, <file>.lock, supervisor.lock.json). A lock is held by
 * a process on this machine; a restored one only blocks its store elsewhere (a
 * stale lock left by a crash is inspected where it happened). This rule wins over
 * every folder entry, so a store's new lock needs no entry of its own.
 */
export const LOCK_NAME = /[.-]lock(\.json)?$/i;
export const LOCK_ENTRY = Object.freeze(E("*.lock", "core", "transient", "local", "never", false,
  "A lock file (any name ending .lock or .lock.json), held by a running process on this machine: never backed up or restored."));

export function classifyStatePath(rel) {
  if (typeof rel !== "string" || /^(?:[\\/]|[a-z]:)|\0/i.test(rel)) return { status: "unknown" };
  const segs = toSegments(rel);
  if (segs.length === 0 || segs.some((s) => s === "..")) return { status: "unknown" };
  if (LOCK_NAME.test(segs[segs.length - 1])) return { status: "known", entry: LOCK_ENTRY };
  if (segs[0] === PACK_STATE_POLICY.root) {
    if (segs.length === 1) return { status: "known", entry: packsRootEntry };
    return isValidPackId(segs[1]) ? { status: "pack", packId: segs[1] } : { status: "invalid-pack" };
  }
  let best = null;
  for (const c of compiled) {
    if (segs.length < c.res.length) continue;
    if (segs.length > c.res.length && !c.subtree) continue;
    if (!c.res.every((re, i) => re.test(segs[i]))) continue;
    if (!best || c.specificity > best.specificity) best = c;
  }
  if (!best) return { status: "unknown" };
  return { status: best.entry.legacy ? "legacy" : "known", entry: best.entry };
}

const packsRootEntry = Object.freeze(E("packs/", "core", "durable", "private", "required", true,
  "Parent of the per-pack folders (packs/<id>/)."));

const MAX_FILES = 5000;

function describe(abs) {
  let st;
  try { st = lstatSync(abs); } catch { return null; }
  return { type: st.isSymbolicLink() ? "symlink" : st.isDirectory() ? "dir" : st.isFile() ? "file" : "other", bytes: st.isFile() ? st.size : 0 };
}

function measure(abs, budget) {
  // Count files and bytes below a folder without following links or reading content.
  let files = 0, bytes = 0, truncated = false;
  const stack = [abs];
  while (stack.length) {
    const dir = stack.pop();
    let names;
    try { names = readdirSync(dir); } catch { continue; }
    for (const name of names.sort()) {
      if (budget.left <= 0) { truncated = true; stack.length = 0; break; }
      const info = describe(join(dir, name));
      if (!info) continue;
      budget.left -= 1;
      if (info.type === "dir") stack.push(join(dir, name));
      else { files += 1; bytes += info.bytes; }
    }
  }
  return { files, bytes, truncated };
}

/**
 * Whether a folder is absent, present but empty, or present with content, so a reader can tell
 * "nothing was ever written here" from "everything here was settled". A file, a link or anything
 * else where a folder belongs is "invalid": it is neither empty nor absent, and nothing can be
 * written there. `accept` limits which names count (a queue counts its records, not its lock
 * files). Never opens a file or follows a link.
 */
export function folderState(abs, accept = () => true) {
  const info = describe(abs);
  if (!info) return "absent";
  if (info.type !== "dir") return "invalid";
  let names;
  try { names = readdirSync(abs); } catch { return "invalid"; }
  return names.some(accept) ? "present" : "empty";
}

/** Whether a file is absent, empty (zero bytes) or present. Anything that is not a regular file is "invalid". */
export function fileState(abs) {
  const info = describe(abs);
  if (!info) return "absent";
  if (info.type !== "file") return "invalid";
  return info.bytes > 0 ? "present" : "empty";
}

/** Top-level locations an install writes as soon as it runs (flagged `expected` in the layout map).
 *  Planned and optional locations are not listed here: they are absent on a healthy install. */
const EXPECTED_TOP = [...new Set(STATE_LAYOUT.filter((e) => e.expected).map((e) => e.path.split("/")[0]))].sort();

/**
 * Read-only inventory of a state folder. Reads directory names, entry types and
 * sizes; opens no file, follows no link, writes nothing. Returns a
 * deterministic, sorted document (no timestamps, no absolute paths).
 *
 * Every top-level name is reported once, with files and bytes counted below a
 * folder (capped, links not followed). packs/ is a parent: each child folder is
 * its own entry. An unrecognized name is reported, never descended into.
 */
export function inventoryState(stateDir, { rootName } = {}) {
  const top = describe(stateDir);
  const base = trimTrailingSeparators(String(stateDir));
  const name = rootName ?? base.split(/[\\/]/).pop();
  const doc = {
    schema: "dodd.state-inventory/1",
    root: name,
    legacyRoot: name === ".jarvis",
    present: !!top && top.type === "dir",
    truncated: false,
    state: !!top && top.type === "dir" ? "empty" : "absent",
    entries: [],
    absent: [],
    unknown: [],
    summary: { known: 0, legacy: 0, pack: 0, invalidPack: 0, unknown: 0, packs: [] },
  };
  if (!doc.present) return doc;
  const out = [];

  const record = (rel, abs, cls, info) => {
    const e = { path: rel, type: info.type, status: cls.status };
    if (cls.entry) {
      e.owner = cls.entry.owner; e.lifetime = cls.entry.lifetime; e.sensitivity = cls.entry.sensitivity;
      e.backup = cls.entry.backup; e.restore = cls.entry.restore; e.layout = cls.entry.path;
      if (cls.entry.target) e.target = cls.entry.target;
    }
    if (cls.packId) { e.owner = `pack:${cls.packId}`; e.sensitivity = PACK_STATE_POLICY.sensitivity; e.backup = PACK_STATE_POLICY.backup; e.restore = PACK_STATE_POLICY.restore; e.layout = PACK_STATE_POLICY.pattern; }
    if (info.type === "dir" && cls.status !== "unknown" && cls.status !== "invalid-pack") {
      Object.assign(e, measure(abs, { left: MAX_FILES }));
    }
    else if (info.type === "file") e.bytes = info.bytes;
    // Present with nothing in it is not the same as never written.
    // A count that stopped at its limit proves nothing is missing, so it is never "empty".
    if (e.files !== undefined || e.bytes !== undefined) e.state = e.truncated || (e.files ?? e.bytes) > 0 ? "present" : "empty";
    // A file where a folder belongs (or the reverse) is neither empty nor present: nothing can use it.
    if (cls.entry && (cls.entry.path.endsWith("/") ? info.type !== "dir" : info.type === "dir")) e.state = "invalid";
    out.push(e);
  };

  // Every top-level name is reported once. packs/ is a parent: each child
  // folder becomes its own pack (or invalid-pack) entry.
  const list = (relDir) => {
    const absDir = relDir ? join(base, ...relDir.split("/")) : base;
    let names;
    try { names = readdirSync(absDir); } catch { return; }
    for (const n of names.sort()) {
      const rel = relDir ? `${relDir}/${n}` : n;
      const abs = join(absDir, n);
      const info = describe(abs);
      if (!info) continue;
      if (rel === PACK_STATE_POLICY.root && info.type === "dir") { list(rel); continue; }
      const cls = relDir === PACK_STATE_POLICY.root && info.type !== "dir"
        ? { status: "invalid-pack" }
        : classifyStatePath(rel);
      record(rel, abs, cls, info);
    }
  };
  list("");

  out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  for (const e of out) {
    if (e.status === "known") doc.summary.known += 1;
    else if (e.status === "legacy") doc.summary.legacy += 1;
    else if (e.status === "pack") { doc.summary.pack += 1; doc.summary.packs.push(e.path.split("/")[1]); }
    else if (e.status === "invalid-pack") { doc.summary.invalidPack += 1; doc.unknown.push(e.path); }
    else { doc.summary.unknown += 1; doc.unknown.push(e.path); }
  }
  doc.entries = out;
  // Present only if something in it is: a folder holding nothing but empty entries is empty.
  doc.state = out.some((e) => e.state !== "empty") ? "present" : "empty";
  doc.truncated = out.some((e) => e.truncated);
  const listed = new Set(out.map((e) => e.path.split("/")[0]));
  doc.absent = EXPECTED_TOP.filter((name) => !listed.has(name));
  doc.unknown.sort();
  doc.summary.packs = [...new Set(doc.summary.packs)].sort();
  return doc;
}
