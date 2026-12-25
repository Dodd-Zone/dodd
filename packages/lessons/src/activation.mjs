// Approved activation for lessons (docs/lessons.md, "Approving lesson changes").
//
// What is approved is a lesson's activation record: the frontmatter fields that
// decide whether, when and how the hooks inject it (title, summary, category,
// status, superseded_by, severity, always, guard, triggers). The digest is the
// SHA-256 of that record's canonical JSON, so the body, `sources`,
// `last_verified`, tags and line endings never need approval, and the verify,
// merge and link rewrites that touch only those fields never approve anything.
//
// <workspace>/.dodd/lessons/activations.json is per machine and is not rebuildable:
//   { version: 2, baselineAt, lessons: { "<lesson id>": { digest, record, text, approvedAt } } }
// `text` is the approved file as it was, kept only to show what changed.
//
// States (readActivationState):
//   none     no file: no baseline yet; lessons load from their current files
//   ok       a baseline: a lesson with no record is pending as new and is not
//            injected; a changed record serves the approved one and is pending;
//            a deleted lesson keeps its approved record until the removal is approved
//   corrupt  the file does not parse or has the wrong shape: no lesson is served,
//            guards included, and approval refuses until it is repaired
//
// Approval is a dashboard click (POST /api/lessons/<id> { action: "approve" });
// there is no CLI or MCP approve. Writes take the same lock the lesson queue uses.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { isHeaderTooLarge } from "../../core-lib/src/frontmatter.mjs";
import { stateDirOf } from "./names.mjs";
import { ID_RE, LESSONS_DIR, parseFrontmatter, validateLesson, writeFileAtomic } from "./store.mjs";
import { renameRetrying } from "../../core-lib/src/fs-atomic.mjs";
import { withQueueLock } from "./queue-state.mjs";

const VERSION = 2;
/** The largest lesson file an approval keeps (its text is stored for the review diff). */
export const APPROVAL_TEXT_MAX = 64 * 1024;
const STATE_MAX = 16 * 1024 * 1024;
const HEX64 = /^[0-9a-f]{64}$/;

export const activationsFile = (ws) => path.join(stateDirOf(ws), "lessons", "activations.json");

const canonical = (v) => (Array.isArray(v) ? v.map(canonical) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical(v[k])])) : v);
const strList = (v) => (Array.isArray(v) ? v.map(String) : []);

/** The activation record of frontmatter that validates (validateLesson has no errors). */
export function activationRecord(fm) {
  const t = fm.triggers ?? {};
  return {
    title: String(fm.title).trim(),
    summary: String(fm.summary).trim(),
    category: fm.category,
    status: fm.status,
    superseded_by: typeof fm.superseded_by === "string" && fm.superseded_by ? fm.superseded_by : null,
    severity: fm.severity,
    always: fm.always === true,
    guard: fm.guard === "ask" || fm.guard === "deny" ? fm.guard : null,
    triggers: { tools: strList(t.tools), input: strList(t.input), prompt: strList(t.prompt), cwd: strList(t.cwd) },
  };
}

/** SHA-256 of an activation record's canonical JSON. */
export const recordDigest = (record) => crypto.createHash("sha256").update(JSON.stringify(canonical(record))).digest("hex");

/** Frontmatter keys for an approved record (null fields are left out, as a file would). */
function recordFrontmatter(record) {
  const out = { title: record.title, summary: record.summary, category: record.category, status: record.status, severity: record.severity, always: record.always, triggers: record.triggers };
  if (record.superseded_by) out.superseded_by = record.superseded_by;
  if (record.guard) out.guard = record.guard;
  return out;
}

const isRecord = (r) =>
  r && typeof r === "object" && !Array.isArray(r) &&
  typeof r.title === "string" && typeof r.summary === "string" && typeof r.category === "string" && typeof r.status === "string" &&
  (r.superseded_by === null || typeof r.superseded_by === "string") && typeof r.severity === "string" && typeof r.always === "boolean" &&
  (r.guard === null || r.guard === "ask" || r.guard === "deny") &&
  r.triggers && typeof r.triggers === "object" && ["tools", "input", "prompt", "cwd"].every((k) => Array.isArray(r.triggers[k]) && r.triggers[k].every((s) => typeof s === "string"));

/** Why an approval entry cannot be used, or null when it can. */
export function entryProblem(entry) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return "the record is not an object";
  if (typeof entry.digest !== "string" || !HEX64.test(entry.digest)) return "the record has no valid digest";
  if (!isRecord(entry.record)) return "the approved fields are missing or have the wrong shape";
  if (recordDigest(entry.record) !== entry.digest) return "the approved fields do not match their digest";
  if (typeof entry.approvedAt !== "string" || Number.isNaN(Date.parse(entry.approvedAt))) return "the record has no approval time";
  if (typeof entry.text !== "string" || entry.text.length > APPROVAL_TEXT_MAX) return "the approved text is missing or too large";
  return null;
}

const TRANSIENT = new Set(["EBUSY", "EPERM", "EACCES", "EAGAIN"]);
/**
 * Read a file, retrying briefly on the errors Windows gives while another process
 * replaces it (an atomic rename in progress, an antivirus scan): EBUSY, EPERM,
 * EACCES. Other errors, and the last transient one, are thrown.
 */
export function readFileRetry(file, { read = (f) => fs.readFileSync(f, "utf8"), attempts = 6, waitMs = 25 } = {}) {
  const sleeper = new Int32Array(new SharedArrayBuffer(4));
  for (let i = 1; ; i++) {
    try {
      return read(file);
    } catch (error) {
      if (!TRANSIENT.has(error?.code) || i >= attempts) throw error;
      Atomics.wait(sleeper, 0, 0, waitMs * i);
    }
  }
}

/**
 * The approval state, read once:
 *   { status: "none" }                    no approval on this machine: no lesson is served until a
 *                                         person approves the current set (approveCurrentLessons)
 *   { status: "ok", baselineAt, lessons }
 *   { status: "corrupt", error }          damaged: no lesson is served
 */
export function readActivationState(ws, { read } = {}) {
  let text;
  try {
    const file = activationsFile(ws);
    if (fs.statSync(file).size > STATE_MAX) return { status: "corrupt", error: "the file is larger than 16 MB" };
    text = readFileRetry(file, read ? { read } : {});
  } catch (error) {
    // No file, however it was lost: nothing is approved, so nothing is served (fail closed).
    if (error?.code === "ENOENT") return { status: "none" };
    return { status: "corrupt", error: `it cannot be read (${error?.code ?? "error"})` };
  }
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    return { status: "corrupt", error: "it is not valid JSON" };
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return { status: "corrupt", error: "it is not an object" };
  if (value.version !== VERSION) return { status: "corrupt", error: `unsupported version ${JSON.stringify(value.version)}` };
  if (!value.lessons || typeof value.lessons !== "object" || Array.isArray(value.lessons)) return { status: "corrupt", error: "it has no lessons map" };
  return { status: "ok", baselineAt: typeof value.baselineAt === "string" ? value.baselineAt : null, lessons: value.lessons };
}

function writeActivationState(ws, state) {
  writeFileAtomic(activationsFile(ws), JSON.stringify({ version: VERSION, baselineAt: state.baselineAt, lessons: state.lessons }, null, 1));
}

/** One lesson as it is now on disk: the exact folder entry, its text, and its record when it validates. */
export function currentLesson(ws, id) {
  const dir = path.join(ws, LESSONS_DIR);
  let exists = false;
  try {
    // The exact directory entry, so a case-insensitive file system cannot map
    // "Approved-Demo" onto "approved-demo".
    exists = fs.readdirSync(dir, { withFileTypes: true }).some((d) => d.isDirectory() && d.name === id) && fs.statSync(path.join(dir, id, "README.md")).isFile();
  } catch {
    exists = false;
  }
  if (!exists) return { id, exists: false, text: null, record: null, digest: null, errors: [] };
  const text = fs.readFileSync(path.join(dir, id, "README.md"), "utf8");
  const fm = parseFrontmatter(text);
  const { errors } = validateLesson(fm, id, !fm && isHeaderTooLarge(text));
  if (errors.length) return { id, exists: true, text, fm, record: null, digest: null, errors };
  const record = activationRecord(fm);
  return { id, exists: true, text, fm, record, digest: recordDigest(record), errors };
}

/**
 * The lesson to serve while a change is pending: the approved activation fields
 * over the current file's other fields (body, sources, dates), or over the
 * approved text's when the current file is missing or does not combine into a
 * valid lesson. Returns { fm } or { error }.
 */
export function servedFrontmatter(entry, id, currentFm) {
  const approvedFm = parseFrontmatter(entry.text);
  for (const base of [currentFm, approvedFm]) {
    if (!base) continue;
    const fm = { ...base, type: "lesson", id };
    for (const k of ["superseded_by", "guard"]) delete fm[k];
    Object.assign(fm, recordFrontmatter(entry.record));
    if (!validateLesson(fm, id).errors.length) return { fm };
  }
  return { error: "the approved lesson no longer validates" };
}

export class ActivationError extends Error {
  /** code: bad-id | not-found | invalid | too-large | stale | corrupt | no-baseline */
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/** The digests an approval compares: the current record's and the approved one's (null when there is none). */
export function lessonDigests(ws, id) {
  const state = readActivationState(ws);
  const cur = currentLesson(ws, id);
  const entry = state.status === "ok" && Object.hasOwn(state.lessons, id) ? state.lessons[id] : undefined;
  return { status: state.status, currentDigest: cur.digest, approvedDigest: entry && !entryProblem(entry) ? entry.digest : null, exists: cur.exists, errors: cur.errors };
}

/**
 * Approve the current activation record of one lesson, or its removal when the
 * folder is gone. Both digests must be what the reviewer saw: a stale one throws
 * ActivationError("stale") and writes nothing. Approving what is already approved
 * returns { alreadyApproved: true } and writes nothing. Serialised with the
 * queue lock, so concurrent approvals of different lessons keep both.
 */
export function approveLesson(ws, id, { expectedCurrentDigest, expectedApprovedDigest, now = new Date() } = {}) {
  if (typeof id !== "string" || !ID_RE.test(id)) throw new ActivationError("bad-id", "bad lesson id");
  return withQueueLock(activationsFile(ws), () => {
    const state = readActivationState(ws);
    if (state.status === "corrupt") throw new ActivationError("corrupt", `The lesson approval state is damaged (${state.error}); preserve .dodd/lessons/activations.json for review. Nothing was approved.`);
    if (state.status === "none") throw new ActivationError("no-baseline", "Lesson approval has no baseline yet: run node ops/scripts/migrate.mjs --apply. Nothing was approved.");
    const cur = currentLesson(ws, id);
    const entry = Object.hasOwn(state.lessons, id) ? state.lessons[id] : undefined;
    const damaged = entry !== undefined && entryProblem(entry) !== null;
    const approvedDigest = entry !== undefined && !damaged ? entry.digest : null;
    if (!cur.exists && entry === undefined) throw new ActivationError("not-found", `no lesson "${id}"`);
    if (cur.exists && cur.errors.length) throw new ActivationError("invalid", `Fix the lesson before approving it: ${cur.errors.join("; ")}`);
    if (cur.exists && cur.text.length > APPROVAL_TEXT_MAX) throw new ActivationError("too-large", `The lesson file is over ${APPROVAL_TEXT_MAX / 1024} KB; shorten it before approving.`);
    if ((expectedCurrentDigest ?? null) !== cur.digest) throw new ActivationError("stale", "The lesson changed since this page was loaded; review the current change before approving.");
    if (!damaged && approvedDigest === cur.digest) return { lesson: id, alreadyApproved: true, digest: cur.digest, approvedAt: entry?.approvedAt ?? null };
    if ((expectedApprovedDigest ?? null) !== approvedDigest) throw new ActivationError("stale", "The approved version changed since this page was loaded; review the current change before approving.");
    const approvedAt = now.toISOString();
    if (cur.exists) state.lessons[id] = { digest: cur.digest, record: cur.record, text: cur.text, approvedAt };
    else delete state.lessons[id];
    writeActivationState(ws, state);
    return { lesson: id, alreadyApproved: false, digest: cur.digest, removed: !cur.exists, approvedAt };
  });
}

const FIELDS = ["title", "summary", "category", "status", "superseded_by", "severity", "always", "guard", "triggers"];

/**
 * What the Pending view shows: each lesson whose activation fields wait for
 * approval, with the approved and current records, the fields that differ and
 * both digests, read together so an approval binds to exactly what was shown.
 * Empty unless there is a baseline. Sorted by id.
 */
export function pendingApprovals(ws) {
  const state = readActivationState(ws);
  if (state.status !== "ok") return [];
  let names = [];
  try {
    names = fs.readdirSync(path.join(ws, LESSONS_DIR), { withFileTypes: true }).filter((d) => d.isDirectory() && ID_RE.test(d.name)).map((d) => d.name);
  } catch {
    /* none */
  }
  const ids = [...new Set([...names, ...Object.keys(state.lessons).filter((k) => ID_RE.test(k))])].sort();
  const out = [];
  for (const id of ids) {
    const cur = currentLesson(ws, id);
    const entry = Object.hasOwn(state.lessons, id) ? state.lessons[id] : undefined;
    const damaged = entry !== undefined && entryProblem(entry) !== null;
    const approved = entry !== undefined && !damaged ? entry.record : null;
    const approvedDigest = approved ? entry.digest : null;
    if (!damaged && cur.digest !== null && cur.digest === approvedDigest) continue;
    if (!damaged && entry === undefined && !cur.record) continue; // a new file with errors: a problem, not an approval
    const tooLarge = cur.exists && cur.text.length > APPROVAL_TEXT_MAX;
    const kind = damaged ? "damaged" : entry === undefined ? (tooLarge ? "too-large" : "new") : !cur.exists ? "removal" : "change";
    const changed = FIELDS.filter((k) => JSON.stringify(canonical(cur.record?.[k] ?? null)) !== JSON.stringify(canonical(approved?.[k] ?? null)));
    out.push({ id, kind, title: cur.record?.title ?? approved?.title ?? id, current: cur.record, approved, changed, currentDigest: cur.digest, approvedDigest, approvedAt: approved ? entry.approvedAt : null, errors: cur.errors });
  }
  return out;
}

/**
 * Write a machine's first approval state (the dashboard's "Approve current lessons",
 * a person's click; also its recovery after damage). `committedOf(id)` returns the
 * text to approve for each lesson (its git HEAD version, or the current file in a
 * workspace without git) or null. Each lesson whose text validates is approved as
 * given: when the working file has the same activation fields it is active as it is,
 * otherwise its change waits while the approved version is served. A lesson with no
 * text (new, uncommitted) waits as new; one over APPROVAL_TEXT_MAX is withheld
 * (tooLarge). With `expected` ({ id: digest }) the approved set must be exactly
 * that, or nothing is written (stale). Refuses over an intact state; with
 * `replaceDamaged` it replaces a damaged one, keeping it beside the new file.
 * Returns { approved, pending, tooLarge } (ids; pending: what waits for approval).
 */
export function createBaseline(ws, committedOf, { now = new Date(), replaceDamaged = false, expected } = {}) {
  return withQueueLock(activationsFile(ws), () => {
    const existing = readActivationState(ws);
    if (existing.status === "ok" || (existing.status === "corrupt" && !replaceDamaged)) throw new ActivationError("exists", "A lesson approval state already exists; approve changes one by one in Review.");
    const dir = path.join(ws, LESSONS_DIR);
    let names = [];
    try {
      names = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith("_")).map((d) => d.name).sort();
    } catch {
      /* no lessons yet: an empty state */
    }
    const lessons = {};
    const approved = [];
    const pending = [];
    const tooLarge = [];
    const approvedAt = now.toISOString();
    for (const name of names) {
      if (!ID_RE.test(name)) continue;
      const cur = currentLesson(ws, name);
      const text = committedOf(name);
      if (typeof text === "string" && text.length > APPROVAL_TEXT_MAX) {
        tooLarge.push(name);
        continue;
      }
      const fm = typeof text === "string" ? parseFrontmatter(text) : null;
      if (fm && !validateLesson(fm, name).errors.length) {
        const record = activationRecord(fm);
        const digest = recordDigest(record);
        lessons[name] = { digest, record, text, approvedAt };
        (cur.digest === digest ? approved : pending).push(name);
      } else if (cur.exists) pending.push(name);
    }
    // The set must be exactly what the person saw, or nothing is written.
    if (expected !== undefined) {
      const want = Object.entries(expected ?? {}).map(([id, d]) => `${id}=${d}`).sort();
      const have = Object.entries(lessons).map(([id, e]) => `${id}=${e.digest}`).sort();
      if (JSON.stringify(want) !== JSON.stringify(have)) throw new ActivationError("stale", "The lessons changed since the page was loaded; reload it and review the set again. Nothing was approved.");
    }
    if (existing.status === "corrupt" && fs.existsSync(activationsFile(ws))) {
      renameRetrying(activationsFile(ws), `${activationsFile(ws)}.damaged-${now.toISOString().replace(/[:.]/g, "-")}`);
    }
    writeActivationState(ws, { baselineAt: approvedAt, lessons });
    return { approved, pending, tooLarge };
  });
}
