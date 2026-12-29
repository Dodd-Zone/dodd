// Synchronous queue transactions shared by the dashboard, CLI and intake jobs.
// Atomic replacement prevents torn writes; this lock also prevents lost updates.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { canonical } from "./small.mjs";

export function readQueueState(file, version, defaults) {
  let text;
  try { text = fs.readFileSync(file, "utf8"); }
  catch (e) { if (e.code === "ENOENT") return defaults(); throw e; }
  let q;
  try { q = JSON.parse(text); }
  catch { throw new Error(`Invalid queue JSON: ${file}; preserve the file and restore a reviewed backup`); }
  if (!q || typeof q !== "object" || Array.isArray(q) || q.version !== version || !Array.isArray(q.items) ||
      q.items.some((i) => !i || typeof i.cid !== "string" || typeof i.status !== "string" || typeof i.source?.path !== "string" || typeof i.draft?.title !== "string" || typeof i.draft?.summary !== "string") ||
      (q.seen !== undefined && (!q.seen || typeof q.seen !== "object" || Array.isArray(q.seen))) ||
      (q.sourceDigests !== undefined && (!q.sourceDigests || typeof q.sourceDigests !== "object" || Array.isArray(q.sourceDigests))) ||
      ["recurrences", "escalations"].some((key) => q[key] !== undefined && (!q[key] || typeof q[key] !== "object" || Array.isArray(q[key])))) {
    throw new Error(`Unsupported or invalid queue state: ${file}; preserve the file for review`);
  }
  return { ...defaults(), ...q };
}

/**
 * Writes who holds the lock that was just made. One that can't be filled, on a full disk, is taken away again: left there it
 * would lock the queue until somebody deletes it by hand. Only this very file: by then the name can be another writer's.
 */
function fillLock(fd, lock, holder) {
  let mine, refused;
  try {
    mine = fs.fstatSync(fd, { bigint: true });
    fs.writeFileSync(fd, holder);
  } catch (e) { refused = e; }
  // The last of it can be refused here, too.
  try { fs.closeSync(fd); } catch (e) { refused ??= e; }
  if (!refused) return;
  try {
    const there = fs.lstatSync(lock, { bigint: true });
    if (mine && there.ino === mine.ino && there.dev === mine.dev) fs.unlinkSync(lock);
  } catch { /* what was refused first is the error to say */ }
  throw refused;
}

// Whose process ids these are: Windows and WSL can share a workspace, and neither sees the processes of the other. On Linux a
// container or a sandbox counts its processes itself, often under the same host name. Undefined: not known, so no lock is taken away.
const here = (() => {
  if (process.platform !== "linux") return `${process.platform}:${os.hostname()}`;
  try { return `linux:${os.hostname()}:${fs.readlinkSync("/proc/self/ns/pid")}`; } catch { return undefined; }
})();

/**
 * Takes away the lock of a writer that was killed. True when it is gone. Never by its age: a living writer may be slow. Two
 * who see the same dead lock could otherwise take away the new one of a third, so only the holder of `.takeover.lock` removes it,
 * and looks once more first: nobody else touches a dead writer's lock.
 */
function dropDeadLock(lock) {
  const dead = () => {
    const { pid, on } = JSON.parse(fs.readFileSync(lock, "utf8"));
    if (!here || on !== here || !Number.isInteger(pid) || pid <= 0) return false;
    try { process.kill(pid, 0); return false; } catch (e) { return e.code === "ESRCH"; }
  };
  const turn = `${lock}.takeover.lock`;
  let fd;
  try {
    if (!dead()) return false;
    fd = fs.openSync(turn, "wx");
    if (!dead()) return false;
    fs.unlinkSync(lock);
    return true;
  } catch { return false; } finally {
    if (fd !== undefined) try { fs.closeSync(fd); fs.unlinkSync(turn); } catch { /* then the next dead lock is reported, as a living one is */ }
  }
}

export function withQueueLock(file, fn, { waitMs = 10000 } = {}) {
  const lock = `${file}.lock`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const token = crypto.randomUUID();
  const until = Date.now() + waitMs;
  const sleeper = new Int32Array(new SharedArrayBuffer(4));
  for (;;) {
    let fd;
    try { fd = fs.openSync(lock, "wx"); }
    catch (e) {
      // Windows reports a lock file that another writer is deleting as EPERM or EACCES
      // ("delete pending"), not EEXIST: that is also "someone holds it", so wait.
      if (e.code !== "EEXIST" && e.code !== "EPERM" && e.code !== "EACCES") throw e;
      if (dropDeadLock(lock)) continue;
      if (Date.now() >= until) throw Object.assign(new Error(`Queue is locked: ${lock}; retry after the writer completes; inspect an interrupted writer before removing its lock, and a ${path.basename(lock)}.takeover.lock beside it`), { code: "QUEUE_LOCKED" });
      Atomics.wait(sleeper, 0, 0, 25);
      continue;
    }
    // What is refused from here on is no other writer: it is said, not waited for.
    fillLock(fd, lock, JSON.stringify({ pid: process.pid, on: here, token }));
    break;
  }
  try { return fn(); }
  finally {
    try {
      if (JSON.parse(fs.readFileSync(lock, "utf8")).token === token) fs.unlinkSync(lock);
    } catch { /* Never remove another writer's lock. */ }
  }
}

export const draftDigest = (draft) => crypto.createHash("sha256").update(JSON.stringify(canonical(draft))).digest("hex").slice(0, 24);

/** A title with case, punctuation and spacing removed: the same title written twice is one idea. */
export const titleKey = (title) => String(title ?? "").normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/**
 * One source's ideas or lesson candidates, the unchanged ones first: they claim their own items, so a new or edited draft placed
 * above an unchanged one under the same title never takes its item (and is never lost).
 * Then the changed ones, first the one whose text is nearest to an item of its title: that one is the edited
 * one, and what is left over is new. Texts with nothing in common keep the order of the source.
 */
export function unchangedFirst(q, { kind, path: rel }, ideas) {
  const items = q.items.filter((i) => i.source?.kind === kind && i.source?.path === rel);
  const known = new Set(items.map((i) => draftDigest(i.draft)));
  const isUnchanged = (c) => known.has(draftDigest(c.draft));
  const kept = new Set(ideas.filter(isUnchanged).map((c) => draftDigest(c.draft)));
  const open = items.filter((i) => !kept.has(draftDigest(i.draft)));
  const nearest = (c) => Math.max(0, ...open.filter((i) => titleKey(i.draft?.title) === titleKey(c.draft.title)).map((i) => likeness(i.draft?.summary, c.draft.summary)));
  const changed = ideas.filter((c) => !isUnchanged(c)).map((c) => ({ c, near: nearest(c) })).sort((a, b) => b.near - a.near);
  return [...ideas.filter(isUnchanged), ...changed.map(({ c }) => c)];
}

/** How much of two texts is the same, 0 to 1, by their runs of three letters: that works without spaces between words, too. */
function likeness(a, b) {
  const [x, y] = [a, b].map((text) => {
    const t = titleKey(text);
    return new Set(Array.from({ length: Math.max(1, t.length - 2) }, (_, i) => t.slice(i, i + 3)));
  });
  const both = [...x].filter((run) => y.has(run)).length;
  return both / (x.size + y.size - both);
}

// Exact draft identity is stable across source reordering. Revisions never inherit
// a decision just because they occupy an old array position or share its title.
// `status` and `expiryDays` are what a new item starts with: both queues hold new ones
// back (admit below). An idea in the proposals queue doesn't expire.
// `taken`: the items that other drafts of this source stand for. A new draft beside them replaces none of them.
export function sourceCandidate(q, { source, draft, why = "", prefix = source.kind, status = "pending", expiryDays = 30, now = Date.now(), taken = new Set() }) {
  const digest = draftDigest(draft);
  const cid = `${prefix}:${source.path}#draft-${digest}`;
  const matches = (i) => i.source?.path === source.path && i.source?.kind === source.kind;
  const exact = q.items.find((i) => matches(i) && draftDigest(i.draft) === digest);
  if (exact) {
    exact.sourceDigest = digest; // Adopt legacy position-based items in place.
    return { existing: exact, cid, digest };
  }
  // Of several with its title the nearest text is the one that was edited; the newest where none is nearer.
  const previous = q.items.filter((i) => matches(i) && !taken.has(i) && i.draft?.title === draft.title)
    .map((i) => ({ i, current: i.supersededBy ? 0 : 1, near: likeness(i.draft.summary, draft.summary) }))
    .sort((a, b) => a.current - b.current || a.near - b.near).at(-1)?.i;
  if (previous) previous.supersededBy = cid;
  const created = new Date(now).toISOString();
  return { cid, digest, item: { cid, source, draft, why, status, created, expiresAt: new Date(Date.parse(created) + expiryDays * 86_400_000).toISOString(), sourceDigest: digest, ...(previous ? { revises: previous.cid } : {}) } };
}

// ---- admission: how many new candidates, and how many new ideas, are offered for a decision

export const INTAKE_MAX_NEW_PER_WEEK = 5;
export const INTAKE_WINDOW_DAYS = 7;

/** Distinct sessions (else source paths) an item has been seen in. */
export const evidenceSessions = (item) => new Set((item.evidence ?? []).map((e) => e.source?.session ?? e.source?.path));

/**
 * Claim key: the category and the title, lower-cased with every run of non-letters and
 * non-digits as one space. Equal keys are one claim; similar titles stay separate (the
 * duplicate hint is enough). A title with nothing left has no key.
 */
export function claimKey(draft) {
  const title = String(draft?.title ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  return title ? crypto.createHash("sha256").update(`${draft.category ?? "topic"}\n${title}`).digest("hex") : null;
}

const decided = (item) => item && item.status !== "pending" && item.status !== "deferred";

/** The held-back items in the order they are admitted: reopened, then revisions of decided items, then most-seen, oldest. */
export function heldOrder(items) {
  const byCid = new Map(items.map((i) => [i.cid, i]));
  const rank = (i) => (i.reopens ? 0 : i.revises && decided(byCid.get(i.revises)) ? 1 : 2);
  return items
    // An older draft that a newer revision replaced is not admitted: the revision takes its place.
    .filter((i) => i.status === "deferred" && !i.supersededBy)
    .sort((a, b) => rank(a) - rank(b) || evidenceSessions(b).size - evidenceSessions(a).size || String(a.created).localeCompare(String(b.created)) || a.cid.localeCompare(b.cid));
}

/** When the items that use up a place were admitted, the oldest first. */
const admittedIn = (items, now, windowDays) => items.map((i) => (i.admittedAt ? Date.parse(i.admittedAt) : NaN)).filter((at) => at > now - windowDays * 86_400_000).sort((a, b) => a - b);

/**
 * The deferred items to admit now (pure): the budget is `max` minus the items admitted in
 * the last `windowDays` days (a rolling window), taken in `heldOrder`. Pending items with no
 * `admittedAt` (from before admission existed) are neither counted nor held.
 */
export function admit(items, { now = Date.now(), max = INTAKE_MAX_NEW_PER_WEEK, windowDays = INTAKE_WINDOW_DAYS } = {}) {
  return heldOrder(items).slice(0, Math.max(0, max - admittedIn(items, now, windowDays).length));
}

/** When the next `count` items get a place at the earliest, in ms (Infinity: never, the limit is 0). A place is free again `windowDays` after it was taken. */
export function placesFrom(items, count, { now = Date.now(), max = INTAKE_MAX_NEW_PER_WEEK, windowDays = INTAKE_WINDOW_DAYS } = {}) {
  const taken = admittedIn(items, now, windowDays);
  return Array.from({ length: count }, () => {
    const at = max <= 0 ? Infinity : taken.length < max ? now : taken[taken.length - max] + windowDays * 86_400_000;
    taken.push(at);
    return at;
  });
}

export function beginIdentityIntake(q) {
  if (q.sourceIdentity !== 2) {
    // One safe re-read adopts legacy exact drafts without changing their cids or
    // decisions. Queue additions remain backward-compatible version 1 records.
    q.seen = {};
    q.sourceIdentity = 2;
  }
}
