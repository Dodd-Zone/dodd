// The lesson queue: candidates waiting for a decision, recurrences of known lessons,
// and the escalation ladder. Machine state in <workspace>/.dodd/lessons/queue.json.
//
// Nothing here writes a lesson on its own: the intake job only fills the queue, and a
// lesson file is written when a person (the dashboard, the CLI, or dodd:improve with
// the user's yes) accepts or merges a candidate, or applies an escalation.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { localDate } from "../../core-lib/src/local-date.mjs";
import { stateDirOf } from "./names.mjs";
import { editFrontmatter, renderDoc } from "./edit.mjs";
import { extractFromLog, intakeProblems, listLogs, parseLog, validateCandidate } from "./logs.mjs";
import { INTAKE_MAX_NEW_PER_WEEK, admit, beginIdentityIntake, claimKey, draftDigest, heldOrder, readQueueState, sourceCandidate, unchangedFirst, withQueueLock } from "./queue-state.mjs";
import { listMemoryCandidates, markMemoryMoved, memoryToDraft } from "./memory.mjs";
import { listSessionFolders } from "./session-roots.mjs";
import { aggregateFacts, listFacts } from "./facts.mjs";
import { ActivationError, activationRecord, recordDigest } from "./activation.mjs";
import { NOTE_MAX, ownerNote, putChangesAsked, takenBy } from "./owner-notes.mjs";
import { assertShown, assertTarget, shownDigest } from "./shown-state.mjs";
import { clip, suggestAll } from "./small.mjs";
import { ID_RE, LESSONS_DIR, firedForSession, loadLessons, parseFrontmatter, readFireLog, today, triggerLint, validateLesson, writeFileAtomic } from "./store.mjs";

const QUEUE_VERSION = 1;
export const CANDIDATE_EXPIRY_DAYS = 30;
const queueFile = (ws) => path.join(stateDirOf(ws), "lessons", "queue.json");

/** The queue, or an empty one. */
export function readQueue(ws) {
  const q = readQueueState(queueFile(ws), QUEUE_VERSION, () => ({ version: QUEUE_VERSION, seen: {}, items: [], recurrences: {}, escalations: {}, memoryBaseline: null }));
  if (!q.recurrences || Array.isArray(q.recurrences) || typeof q.recurrences !== "object" || Object.values(q.recurrences).some((v) => !Array.isArray(v)) || !q.escalations || Array.isArray(q.escalations) || typeof q.escalations !== "object") throw new Error("Invalid lesson queue recurrences or escalations; preserve the queue for review");
  return q;
}

/** Read, change and write the queue in one step (atomic write). */
export function mutateQueue(ws, fn) {
  return withQueueLock(queueFile(ws), () => {
    const q = readQueue(ws);
    const result = fn(q);
    saveQueue(ws, q);
    return result;
  });
}

function saveQueue(ws, q) {
  q.version = QUEUE_VERSION;
  q.updated = new Date().toISOString();
  writeFileAtomic(queueFile(ws), JSON.stringify(q, null, 1));
}

const short = (s) => crypto.createHash("sha256").update(s).digest("hex").slice(0, 10);

/** A lesson id from a title: lower-case words joined by -, at most 6 words. A title that is mostly in another script than
 *  Latin gets a short mark of its whole text, or all such lessons would have the same id. */
export function slugify(title) {
  const text = String(title).trim();
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .slice(0, 6)
    .join("-");
  const letters = text.match(/\p{L}/gu) ?? [], latin = letters.filter((l) => /[a-z]/i.test(l));
  return words && latin.length * 2 >= letters.length ? words : `${words || "lesson"}-${short(text)}`;
}

const DAY = 86_400_000;
const iso = (ms) => new Date(ms).toISOString();
const evidenceOf = (source, draft, sourceDigest, at) => ({ source: { kind: source.kind, path: source.path, session: source.session ?? null, date: source.date ?? null }, draftDigest: draftDigest(draft), sourceDigest, at });

/** A new candidate is collected and held back (deferred); `admitQueue` offers it when the weekly budget has room. */
function pushCandidate(q, { cid, source, draft, why = "", now = Date.now(), expiryDays = CANDIDATE_EXPIRY_DAYS, claim = claimKey(draft) }) {
  if (q.items.some((i) => i.cid === cid)) return null;
  const item = { cid, status: "deferred", source, draft, why, created: iso(now), expiresAt: iso(now + expiryDays * DAY), claimKey: claim, evidence: [evidenceOf(source, draft, draftDigest(draft), iso(now))] };
  q.items.push(item);
  return item;
}

/** Move the deferred items the weekly budget allows to pending, each with its own expiry clock. Returns how many. */
/** The budget and expiry in force: what the caller passes, else what the last intake run recorded, else the defaults. */
function settingsOf(q, { maxNewPerWeek, expiryDays } = {}) {
  return { maxNewPerWeek: maxNewPerWeek ?? q.intake?.maxNewPerWeek ?? INTAKE_MAX_NEW_PER_WEEK, expiryDays: expiryDays ?? q.intake?.expiryDays ?? CANDIDATE_EXPIRY_DAYS };
}

function admitQueue(q, { now = Date.now(), maxNewPerWeek, expiryDays } = {}) {
  ({ maxNewPerWeek, expiryDays } = settingsOf(q, { maxNewPerWeek, expiryDays }));
  const picked = admit(q.items, { now, max: maxNewPerWeek });
  for (const item of picked) admitItem(item, now, expiryDays);
  return picked.length;
}
function admitItem(item, now, expiryDays) {
  Object.assign(item, { status: "pending", admittedAt: iso(now), expiresAt: iso(now + expiryDays * DAY) });
}

/**
 * Admit one held-back candidate now, over the weekly budget (the owner's override). It
 * counts in the window like any admitted item. `expected` (here and in the decisions below):
 * the candidate's shownDigest; when the stored one differs, nothing is written (shown-state.mjs).
 * One that was shown and is offered already (the intake or an earlier click admitted it) is
 * returned as it is, and nothing is written.
 */
export function admitCandidate(ws, cid, { now = Date.now(), expected } = {}) {
  return withQueueLock(queueFile(ws), () => {
    const q = readQueue(ws);
    const item = q.items.find((i) => i.cid === cid);
    assertShown("candidate", item, expected);
    if (expected !== undefined && item.status === "pending") return item;
    if (!item) throw new Error(`no candidate ${cid}`);
    if (item.status !== "deferred") throw new Error(`candidate ${cid} is already ${item.status}`);
    if (item.supersededBy) throw new Error(`candidate ${cid} was superseded by ${item.supersededBy}; admit that one`);
    admitItem(item, now, settingsOf(q).expiryDays);
    saveQueue(ws, q);
    return item;
  });
}

/** Add a candidate by hand (the migration tool, dodd:improve). Validated first; held back like any new candidate until the budget has room. */
export function addCandidate(ws, { source, draft, why = "" }, opts = {}) {
  const errors = validateCandidate(draft);
  if (errors.length) throw new Error(errors.join("; "));
  const cid = `${source.kind}:${short(JSON.stringify([source, draft.title]))}`;
  return mutateQueue(ws, (q) => {
    const { expiryDays } = settingsOf(q, opts);
    const item = pushCandidate(q, { cid, source, draft, why, ...opts, expiryDays }) ?? q.items.find((i) => i.cid === cid);
    admitQueue(q, opts);
    return item;
  });
}

/** The ops-runs folders of improvement reports: the weekly job's and dodd:improve's. */
export const IMPROVE_REPORT_DIRS = ["dodd-improve-weekly", "dodd-improve"];

/** Improvement reports whose YAML blocks may hold lesson-candidates (and improvement-candidates). */
export function listReports(ws) {
  const out = [];
  const walk = (d) => {
    let entries = [];
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".md")) out.push({ file: p, rel: path.relative(path.join(ws, "content"), p).replace(/\\/g, "/"), mtimeMs: fs.statSync(p).mtimeMs });
    }
  };
  for (const name of IMPROVE_REPORT_DIRS) walk(path.join(ws, "content", "ops-runs", name));
  return out;
}

/** Reports kept in a session folder: <session folder>/report.md. */
export function listSessionReports(ws) {
  const out = [];
  for (const s of listSessionFolders(path.join(ws, "content"))) {
    const file = path.join(s.abs, "report.md");
    try {
      out.push({ file, rel: `${s.rel}/report.md`, session: s.name, mtimeMs: fs.statSync(file).mtimeMs });
    } catch {
      /* no report in this session */
    }
  }
  return out;
}

/**
 * The intake: read logs and improvement reports that changed since the last run, and
 * new memory files, into the queue. Returns counts. `memDir` is the auto-memory folder
 * (null to skip). On the first run with a memory folder, its existing files are not
 * offered (that is the migration backlog, moved by hand): only memories written later.
 */
export function runIntake(ws, { memDir = null, now = Date.now(), ...given } = {}) {
  // A recurrence names a lesson on disk, approved or not: while lessons are paused
  // (no approval on this machine) or a change waits, its recurrences still count.
  const { lessons, pending } = loadLessons(ws);
  const ids = new Set([...lessons.map((l) => l.id), ...pending.map((p) => p.id)]);
  try {
    for (const d of fs.readdirSync(path.join(ws, LESSONS_DIR), { withFileTypes: true })) {
      if (d.isDirectory() && ID_RE.test(d.name) && fs.existsSync(path.join(ws, LESSONS_DIR, d.name, "README.md"))) ids.add(d.name);
    }
  } catch {
    /* no lessons folder */
  }
  const counts = { logsRead: 0, candidates: 0, recurrences: 0, memories: 0, unknownLessons: 0, claims: 0, reopened: 0, admitted: 0, errors: [] };
  mutateQueue(ws, (q) => {
    // Not passed (a plain `lessons.mjs intake`): keep what the last run recorded.
    const { maxNewPerWeek, expiryDays } = settingsOf(q, given);
    const opts = { now, expiryDays };
    expirePending(q, now);
    beginIdentityIntake(q);
    backfillClaims(q);
    const sources = [
      ...listLogs(ws).map((l) => ({ ...l, kind: "log" })),
      ...listReports(ws).map((r) => ({ ...r, kind: "report" })),
      ...listSessionReports(ws).map((r) => ({ ...r, kind: "report" })),
    ];
    for (const src of sources) {
      let parsed;
      let digest;
      try {
        const text = fs.readFileSync(src.file, "utf8");
        digest = draftDigest(text);
        if (q.sourceDigests?.[src.rel] === digest) continue;
        counts.logsRead++;
        parsed = parseLog(text);
      } catch {
        counts.errors.push({ path: src.rel, error: "Could not read source" });
        continue;
      }
      const errors = intakeProblems(parsed, "lesson");
      for (const error of errors) counts.errors.push({ path: src.rel, error });
      const ex = extractFromLog(parsed);
      // No session id in the log: the sibling summary.md records it (session_id).
      if (!ex.sessionId && src.kind === "log") {
        try {
          const sid = parseFrontmatter(fs.readFileSync(path.join(path.dirname(src.file), "summary.md"), "utf8"))?.session_id;
          if (typeof sid === "string" && sid.trim()) ex.sessionId = sid.trim();
        } catch {
          /* no summary.md */
        }
      }
      const source = { kind: src.kind, path: src.rel, session: src.session ?? null, date: ex.date };
      const taken = new Set();
      for (const c of unchangedFirst(q, source, ex.candidates)) {
        const incoming = sourceCandidate(q, { source, draft: c.draft, why: c.why, status: "deferred", expiryDays, now, taken });
        const done = collect(q, incoming, { ...opts, ws, ids, sessionId: ex.sessionId, counts, taken });
        // With every earlier draft that it replaces: they have their answer, too.
        for (let i = incoming.existing ?? incoming.item; i && !taken.has(i); ) {
          taken.add(i);
          const { revises } = i;
          i = revises && q.items.find((x) => x.cid === revises);
        }
        if (done === "new") counts.candidates++;
      }
      for (const r of ex.recurrences) {
        if (!ids.has(r.lesson)) {
          counts.unknownLessons++;
          counts.errors.push({ path: src.rel, error: `recurrence-of names unknown lesson ${r.lesson}` });
          continue;
        }
        const list = (q.recurrences[r.lesson] ??= []);
        const key = `${src.rel}#recurrence-${draftDigest({ lesson: r.lesson, what: r.what })}`;
        const known = list.find((x) => x.key === key || (x.path === src.rel && x.what === r.what));
        if (known) {
          // The log was edited (that is why it is read again): refresh what it says, keep when it was first recorded.
          if (r.injected !== null) known.fired = r.injected;
          known.what = r.what;
          continue;
        }
        // The log's `injected` wins; else "it fired somewhere in that session" (which cannot tell
        // whether the injection came before or after the problem).
        const fired = r.injected ?? (ex.sessionId ? firedForSession(ws, ex.sessionId).has(r.lesson) : null);
        // `claudeSession` is the queue record's field name (queue.json); it holds any harness's id.
        list.push({ key, path: src.rel, session: src.session ?? null, date: ex.date, claudeSession: ex.sessionId, fired, what: r.what, recordedAt: new Date(now).toISOString() });
        counts.recurrences++;
      }
      if (!counts.errors.some((e) => e.path === src.rel)) {
        q.seen[src.rel] = src.mtimeMs;
        (q.sourceDigests ??= {})[src.rel] = digest;
      }
    }
    if (memDir && fs.existsSync(memDir)) {
      if (q.memoryBaseline == null) q.memoryBaseline = now;
      for (const m of listMemoryCandidates(memDir)) {
        // Whole milliseconds: file times can be finer than the baseline's Date.now(), so a
        // memory written in the same millisecond as the first intake still counts as existing.
        if (Math.floor(m.mtimeMs) <= q.memoryBaseline) continue;
        const source = { kind: "memory", path: `memory: ${path.basename(m.file)}`, memFile: m.file, date: localDate(new Date(m.mtimeMs)) };
        const done = collect(q, sourceCandidate(q, { source, draft: memoryToDraft(m), status: "deferred", expiryDays, now }), { ...opts, ws, ids, counts });
        if (done === "new") counts.memories++;
      }
    }
    counts.facts = factsCandidates(ws, q, opts, counts);
    counts.candidates += counts.facts;
    counts.admitted = admitQueue(q, { now, maxNewPerWeek, expiryDays });
    counts.held = heldOrder(q.items).length;
    q.intake = { at: new Date(now).toISOString(), errors: counts.errors, maxNewPerWeek, expiryDays };
  });
  return counts;
}

function expirePending(q, now) {
  for (const item of q.items) {
    if ((item.status === "pending" || item.status === "deferred") && typeof item.expiresAt === "string" && Date.parse(item.expiresAt) <= now) {
      item.expiredFrom = item.status;
      item.status = "expired";
      item.expiredAt = iso(now);
    }
  }
}

// ------------------------------------------------------------------ claims and evidence

/** Old queue items get a claim key and their one piece of evidence once. Items that have them are left alone. */
function backfillClaims(q) {
  for (const item of q.items) {
    if (item.evidence) continue;
    item.claimKey ??= item.cid.startsWith("facts:") ? item.cid : claimKey(item.draft);
    item.evidence = [evidenceOf(item.source, item.draft, item.sourceDigest ?? draftDigest(item.draft), item.created)];
  }
}

const CLAIM_RANK = { pending: 0, deferred: 0, accepted: 1, merged: 1, rejected: 2, expired: 3 };

/**
 * What to do with a candidate from sourceCandidate: nothing (the same draft is already
 * queued); a revision of an earlier draft of the same source; the same claim as an item from
 * another source (evidence is added to that item and no new item is made); or a new item.
 * Returns "new" | "revision" | "claim" | null.
 */
function collect(q, incoming, { ws, ids, now, expiryDays, sessionId = null, counts, taken = new Set() }) {
  const item = incoming.item;
  if (!item) return null;
  item.claimKey = claimKey(item.draft);
  item.evidence = [evidenceOf(item.source, item.draft, incoming.digest, iso(now))];
  let owner = !item.revises && item.claimKey && q.items.filter((i) => i.claimKey === item.claimKey && !i.supersededBy && !taken.has(i)).sort((a, b) => CLAIM_RANK[a.status] - CLAIM_RANK[b.status] || String(a.created).localeCompare(String(b.created)))[0];
  // The same source with a retitled draft (case or punctuation) is a revision of that item, not a claim against itself.
  if (owner && (owner.status === "pending" || owner.status === "deferred") && owner.evidence.some((e) => e.source.path === item.source.path)) {
    item.revises = owner.cid;
    owner.supersededBy = item.cid;
    owner = null;
  }
  if (item.revises) {
    // A revision of a candidate that is still waiting takes its place: status, clock, evidence, reopen record and the
    // owner's note, which was about the earlier version (changesAskedOf).
    // A revision of a decided one is a new item that needs budget (heldOrder ranks it second).
    const previous = q.items.find((i) => i.cid === item.revises);
    if (previous && (previous.status === "pending" || previous.status === "deferred")) {
      Object.assign(item, { status: previous.status, expiresAt: previous.expiresAt, evidence: [...(previous.evidence ?? []), ...item.evidence] });
      for (const key of ["reopens", "reopenedAt", "history", "changesAsked"]) if (previous[key] !== undefined) item[key] = previous[key];
    }
    q.items.push(item);
    return "revision";
  }
  if (!owner) {
    q.items.push(item);
    return "new";
  }
  const evidence = item.evidence[0];
  const known = owner.evidence.some((e) => e.source.path === evidence.source.path && e.draftDigest === evidence.draftDigest);
  if (!known) {
    // Reopening needs a session and a source this claim has not been seen in, dated after it expired.
    const distinct = !owner.evidence.some((e) => e.source.path === evidence.source.path || (evidence.source.session && e.source.session === evidence.source.session));
    // The source's own date, on a later day than the expiry: the time it was read says nothing about when it happened.
    const date = Date.parse(evidence.source.date ?? "");
    const reopen = owner.status === "expired" && distinct && Number.isFinite(date) && Date.parse(owner.expiredAt) < date;
    owner.evidence.push(evidence);
    if (reopen) reopenItem(owner, now, expiryDays, counts);
    if ((owner.status === "accepted" || owner.status === "merged") && owner.lesson && ids?.has(owner.lesson)) recordClaimRecurrence(q, ws, owner, evidence, sessionId, now, counts);
  }
  (counts.claimOf ??= []).push({ cid: item.cid, into: owner.cid, status: owner.status });
  counts.claims++;
  return "claim";
}

/** The claim came back after its lesson was decided: record it against the lesson, as a log's recurrence-of would. */
function recordClaimRecurrence(q, ws, owner, evidence, sessionId, now, counts) {
  const list = (q.recurrences[owner.lesson] ??= []);
  const key = `${evidence.source.path}#claim-${evidence.draftDigest}`;
  if (list.some((r) => r.key === key)) return;
  const fired = sessionId ? firedForSession(ws, sessionId).has(owner.lesson) : null;
  list.push({ key, path: evidence.source.path, session: evidence.source.session, date: evidence.source.date, claudeSession: sessionId, fired, what: `The candidate "${owner.draft.title}" was seen again after it became this lesson`, recordedAt: iso(now) });
  counts.recurrences++;
}

/** An expired claim with new, distinct evidence is held back again, first in line. The earlier expiry stays in history. */
function reopenItem(item, now, expiryDays, counts) {
  (item.history ??= []).push({ event: "expired", at: item.expiredAt, from: item.expiredFrom ?? "pending" });
  delete item.expiredAt;
  delete item.expiredFrom;
  // The held-back clock restarts: expiresAt is long past, and the item would expire again at once.
  Object.assign(item, { status: "deferred", reopenedAt: iso(now), reopens: (item.reopens ?? 0) + 1, expiresAt: iso(now + expiryDays * DAY) });
  counts.reopened++;
}

/** The session facts (facts.mjs) a failure must recur in, over this many days, to be offered. */
export const FACTS_MIN_SESSIONS = 3;
export const FACTS_WINDOW_DAYS = 30;
/** At most this many new facts candidates per intake run: the queue is decided by hand. */
export const FACTS_MAX_NEW = 3;

/** Codex's transcript names its shell tools so; its hook calls each of them Bash (codex-hook.mjs). */
const CODEX_SHELL = new Set(["exec_command", "shell_command", "shell"]);

const reEscape = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Lesson candidates from the session facts files: a tool failure (or a denied call) with the
 * same signature in FACTS_MIN_SESSIONS or more sessions in the last FACTS_WINDOW_DAYS. Each
 * signature is offered once (its cid stays in the queue whatever the decision), at most
 * FACTS_MAX_NEW a run, most widespread first. Returns how many were added.
 */
function factsCandidates(ws, q, { now, expiryDays }, counts) {
  let added = 0;
  const rowsSince = (sinceIso) => {
    const agg = aggregateFacts(listFacts(ws, { sinceIso }), { minSessions: FACTS_MIN_SESSIONS });
    return [...agg.errors.map((x) => ({ ...x, kind: "error" })), ...agg.denied.map((x) => ({ ...x, kind: "denied" }))].sort((a, b) => b.sessions - a.sessions || b.n - a.n);
  };
  const cidOf = (x) => `facts:${x.kind}:${crypto.createHash("sha1").update(`${x.tool}\u0000${x.sig}`).digest("hex").slice(0, 12)}`;
  try {
    const rows = rowsSince(new Date(now - FACTS_WINDOW_DAYS * 86_400_000).toISOString());
    for (const x of rows) {
      const cid = cidOf(x);
      // An expired signature comes back when FACTS_MIN_SESSIONS sessions fail the same way after it expired.
      const expired = q.items.find((i) => i.cid === cid && i.status === "expired" && i.expiredAt);
      if (expired && rowsSince(expired.expiredAt).some((r) => cidOf(r) === cid)) {
        expired.evidence.push({ source: expired.source, draftDigest: draftDigest(expired.draft), sourceDigest: draftDigest(expired.draft), at: iso(now) });
        reopenItem(expired, now, expiryDays, counts);
      }
      if (added >= FACTS_MAX_NEW) continue;
      const sig = x.sig.length > 110 ? `${x.sig.slice(0, 109)}…` : x.sig;
      // Plain lessons are shown before some tools only (triggerLint). For another tool the draft gets no trigger: its name
      // as a prompt word ("edit", "read") would fit nearly any message, and a guard would stop each of its calls.
      const triggers = { tools: [`^${reEscape(CODEX_SHELL.has(x.tool) ? "Bash" : x.tool)}$`] };
      // triggerLint lets any name with "mcp" pass, because it reads patterns; this is one exact name, such as ReadMcpResourceTool.
      const dead = triggerLint(triggers).neverFires || (/mcp/i.test(x.tool) && !x.tool.startsWith("mcp__"));
      const draft = {
        title: `${x.kind === "denied" ? "Repeatedly denied" : "Repeated failure"}: ${x.tool}: ${sig}`.slice(0, 160),
        summary: `${x.tool} ${x.kind === "denied" ? "was denied" : "failed"} with "${sig}" in ${x.sessions} sessions. Find the usual cause and say how to avoid it.`.slice(0, 240),
        category: x.kind === "denied" ? "behaviour" : "action",
        severity: "medium",
        ...(dead ? {} : { triggers }),
      };
      if (validateCandidate(draft).length) continue;
      const pushed = pushCandidate(q, {
        cid,
        now,
        expiryDays,
        claim: cid, // a facts candidate is its own claim: its signature
        source: { kind: "facts", path: ".dodd/sessions/*/facts.jsonl", session: null, date: localDate(new Date(now)) },
        draft,
        why: `${x.n} time(s) in ${x.sessions} sessions over ${FACTS_WINDOW_DAYS} days (session facts, no log needed)${dead ? `. It came without a trigger, because a lesson can't be shown before a call of ${x.tool}. It reaches a session only with one, such as words of a message.` : ""}`,
      });
      if (pushed) added++;
    }
  } catch {
    /* no facts: nothing to add */
  }
  return added;
}

// ------------------------------------------------------------------ decisions

function pendingItem(q, cid, expected) {
  const item = q.items.find((i) => i.cid === cid);
  assertShown("candidate", item, expected);
  if (!item) throw new Error(`no candidate ${cid}`);
  if (item.status !== "pending") throw new Error(`candidate ${cid} is already ${item.status}`);
  return item;
}

const sourceRef = (item) => item.source.path;

/** Point a moved memory at its lesson. A failure is recorded, never undoes the lesson. */
function moveMemory(item, lessonId) {
  if (item.source.kind !== "memory" || !item.source.memFile) return;
  try {
    const current = listMemoryCandidates(path.dirname(item.source.memFile)).find((m) => m.file === item.source.memFile);
    if (!current || draftDigest(memoryToDraft(current)) !== draftDigest(item.draft)) throw new Error("Memory changed since this candidate was collected; the current file was preserved for review");
    item.memory = markMemoryMoved(item.source.memFile, lessonId);
  } catch (e) {
    item.memoryError = e.message;
  }
}

/** The lesson file a candidate would become, after `edits` (title, summary, id, ...). */
export function lessonFromCandidate(item, edits = {}) {
  const d = { ...item.draft, ...Object.fromEntries(Object.entries(edits).filter(([, v]) => v !== undefined && v !== "")) };
  const id = d.id && ID_RE.test(d.id) ? d.id : slugify(d.title);
  const triggers = {};
  for (const k of ["tools", "input", "prompt", "cwd"]) if (Array.isArray(d.triggers?.[k]) && d.triggers[k].length) triggers[k] = d.triggers[k].map(String);
  const fm = {
    type: "lesson",
    id,
    title: String(d.title).trim(),
    summary: String(d.summary).trim(),
    category: d.category ?? "topic",
    status: "active",
    severity: d.severity ?? "medium",
    triggers,
    always: d.always === true,
    // A guard gates matching tool calls; validateLesson refuses one without triggers.tools.
    ...(d.guard === "ask" || d.guard === "deny" ? { guard: d.guard } : {}),
    created: today(),
    last_verified: today(),
    sources: [sourceRef(item)],
    recurrences: [],
    portable: d.portable === true,
  };
  const detail = typeof d.detail === "string" && d.detail.trim() ? d.detail.trim() : fm.summary;
  const body = `\n## Lesson\n\n${detail}\n${item.why ? `\n## Why\n\n${item.why}\n` : ""}`;
  return { id, fm, body };
}

/**
 * Accept a candidate: write it as a new lesson, mark it accepted, and move its memory.
 * `expected` stands for the stored candidate, also when `edits` change some of its fields.
 */
export function acceptCandidate(ws, cid, edits = {}, { expected } = {}) {
  return mutateQueue(ws, (q) => {
    const item = pendingItem(q, cid, expected);
    const { id, fm, body } = lessonFromCandidate(item, edits);
    const { errors } = validateLesson(fm, id);
    if (errors.length) throw new Error(errors.join("; "));
    const file = path.join(ws, LESSONS_DIR, id, "README.md");
    if (fs.existsSync(file)) throw new Error(`a lesson "${id}" already exists: merge into it, or pick another id`);
    writeFileAtomic(file, renderDoc(fm, body));
    Object.assign(item, { status: "accepted", lesson: id, decidedAt: new Date().toISOString() });
    delete item.suggestion;
    moveMemory(item, id);
    // The activation digest of what was written: the dashboard approves exactly this.
    return { lesson: id, file, memoryError: item.memoryError, digest: recordDigest(activationRecord(fm)) };
  });
}

/**
 * The README of lesson `id`, which must be a plain lesson id (ID_RE) naming a direct child
 * folder of the lessons folder (a real one, not a link out of it). Anything else (separators
 * of either platform, "..", drive letters, a non-string) is refused before a path is built from it.
 */
function lessonReadme(ws, id) {
  if (typeof id !== "string" || !ID_RE.test(id)) throw new Error("into must be a lesson id (a-z, 0-9, -)");
  const dir = path.resolve(ws, LESSONS_DIR);
  const file = path.join(dir, id, "README.md");
  if (path.dirname(path.dirname(file)) !== dir) throw new Error("into must be a lesson id (a-z, 0-9, -)");
  // A lesson folder that is a link or junction, or a README that is a link, would lead the
  // rewrite out of the lessons folder: the real folder must sit directly in the real lessons folder.
  try {
    const folder = path.dirname(file);
    if (fs.existsSync(folder) && (path.dirname(fs.realpathSync(folder)) !== fs.realpathSync(dir) || fs.lstatSync(file).isSymbolicLink())) {
      throw new Error("into must be a lesson folder inside the lessons folder, not a link out of it");
    }
  } catch (error) {
    // A missing README is mergeCandidate's "no lesson"; anything else unreadable is refused.
    if (error.code !== "ENOENT") throw error;
  }
  return file;
}

/**
 * Merge a candidate into an existing lesson: add it as a source, re-verify the lesson.
 * `expectedInto`: the shownDigest of the lesson's file ("lesson-target"), compared with the
 * text the edit is made on.
 */
export function mergeCandidate(ws, cid, into, { expected, expectedInto } = {}) {
  return mutateQueue(ws, (q) => {
    const item = pendingItem(q, cid, expected);
    const file = lessonReadme(ws, into);
    if (!fs.existsSync(file)) {
      assertTarget("lesson-target", null, expectedInto);
      throw new Error(`no lesson "${into}"`);
    }
    editFrontmatter(file, (doc, text) => {
      assertTarget("lesson-target", text, expectedInto);
      const cur = doc.get("sources", true);
      const ref = sourceRef(item);
      const list = Array.isArray(doc.toJS().sources) ? doc.toJS().sources : [];
      if (!list.includes(ref)) {
        if (cur && typeof cur.add === "function") cur.add(ref);
        else doc.set("sources", [...list, ref]);
      }
      doc.set("last_verified", today());
    });
    Object.assign(item, { status: "merged", lesson: into, decidedAt: new Date().toISOString() });
    delete item.suggestion;
    moveMemory(item, into);
    return { lesson: into, file, memoryError: item.memoryError };
  });
}

/** Reject once, with the owner's reason (`note`); retries reuse the private receipt without rewriting the queue, so the
 *  first decision stays as it was taken. `decidedBy`: "me" only from the dashboard's own route, after its check.
 *  `waitMs`: how long to wait for the queue's lock. */
export function rejectCandidate(ws, cid, { expected, note, decidedBy, waitMs } = {}) {
  const decisionNote = ownerNote(note, "reason"), by = takenBy(decidedBy);
  return withQueueLock(queueFile(ws), () => {
    const q = readQueue(ws);
    const previous = q.items.find((item) => item.cid === cid);
    if (previous?.status === "rejected" && previous.rejectionOutcome !== undefined && (expected === undefined || shownDigest("candidate", previous) === expected)) {
      if (!previous.rejectionOutcome || typeof previous.rejectionOutcome.id !== "string"
          || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(previous.rejectionOutcome.id)
          || typeof previous.decidedAt !== "string" || !Number.isFinite(Date.parse(previous.decidedAt))) {
        throw new Error("Invalid private lesson rejection receipt; preserve the queue for review");
      }
      return { cid };
    }
    const item = pendingItem(q, cid, expected);
    Object.assign(item, {
      status: "rejected", decidedAt: new Date().toISOString(), ...by, ...(decisionNote ? { decisionNote } : {}),
      rejectionOutcome: { id: crypto.randomUUID() },
    });
    delete item.suggestion;
    saveQueue(ws, q);
    return { cid };
  }, { waitMs });
}

/** The owner asks for changes to a candidate that waits, held back ones too. It decides nothing: it waits as before. */
export function askCandidateChanges(ws, cid, note, { expected } = {}) {
  return mutateQueue(ws, (q) => {
    const item = q.items.find((i) => i.cid === cid);
    if (item?.status !== "deferred") pendingItem(q, cid, expected);
    else assertShown("candidate", item, expected);
    putChangesAsked("candidate", item, note);
    return item;
  });
}

/**
 * The shareable outcome of a rejection, from its private receipt, or null when there is none
 * (a candidate still pending or decided another way, a historical rejection that has no
 * receipt, or a receipt that does not parse). The identity is the receipt id and the sequence
 * is the decision time, so a retry builds the same record. The caller publishes it with
 * `publishOutcome` from @dodd/core-lib/outcomes (this package stays free of that import so the
 * plugin hooks can load it with no build step). Only a short hash of the candidate's id is carried:
 * the id of a scanned candidate holds the source path (and so session folder and memory file names),
 * and not its title, summary, detail or session either.
 */
export function rejectionOutcomeOf(ws, cid) {
  const item = readQueue(ws).items.find((i) => i.cid === cid);
  const id = item?.rejectionOutcome?.id;
  if (item?.status !== "rejected" || typeof id !== "string" || typeof item.decidedAt !== "string" || !Number.isFinite(Date.parse(item.decidedAt))) return null;
  return {
    store: "lesson", id, seq: Date.parse(item.decidedAt), effect: "rejected", at: new Date(item.decidedAt).toISOString(),
    subject: "lesson candidate", summary: `Rejected lesson candidate ${crypto.createHash("sha256").update(cid).digest("hex").slice(0, 10)}`,
  };
}

// ------------------------------------------------------------------ suggestions

/**
 * What a suggestion can recommend for a candidate. "tool-fix": the right answer is a
 * code or config change, not a reminder (the note says where; the candidate may wait
 * until it ships). "keep": leave it waiting, with a note on what decides it.
 */
export const CANDIDATE_SUGGESTIONS = ["accept", "merge", "reject", "tool-fix", "keep"];

function setCandidateSuggestion(q, cid, s, at) {
  const item = pendingItem(q, cid);
  if (s === null) {
    delete item.suggestion;
    return item;
  }
  if (!s || typeof s !== "object" || Array.isArray(s)) throw new Error("a suggestion must be a mapping");
  const errors = [];
  if (!CANDIDATE_SUGGESTIONS.includes(s.action)) errors.push(`action must be one of ${CANDIDATE_SUGGESTIONS.join(", ")}`);
  // A merge target is a lesson id; it may not exist yet when another candidate of the same
  // cluster is to be accepted first (its id), so only the shape is checked here.
  if (s.action === "merge" && !(typeof s.target === "string" && ID_RE.test(s.target))) errors.push("a merge suggestion needs target: a lesson id (a-z, 0-9, -)");
  if (!String(s.note ?? "").trim()) errors.push("note is required: why this action");
  let draft;
  if (s.draft !== undefined) {
    if (!s.draft || typeof s.draft !== "object" || Array.isArray(s.draft)) errors.push("draft must be a mapping");
    else {
      const keep = ["id", "title", "summary", "category", "severity", "triggers", "detail", "guard"];
      draft = Object.fromEntries(Object.entries(s.draft).filter(([k, v]) => keep.includes(k) && v !== undefined && v !== null && v !== ""));
      errors.push(...validateCandidate({ ...item.draft, ...draft }).map((e) => `draft: ${e}`));
      if (draft.id !== undefined && !ID_RE.test(String(draft.id))) errors.push("draft: id must be a-z, 0-9, -");
    }
  }
  if (errors.length) throw new Error(errors.join("; "));
  item.suggestion = Object.fromEntries(
    Object.entries({ action: s.action, target: s.target ? String(s.target) : undefined, note: clip(s.note, NOTE_MAX), draft, by: s.by ? clip(s.by, 80) : undefined, at }).filter(([, v]) => v),
  );
  return item;
}

/**
 * Put a suggestion next to one pending candidate: { action, target?, note, draft?, by? }
 * (`draft` holds suggested edits for Accept). null clears it. It decides nothing.
 */
export function suggestCandidate(ws, cid, suggestion) {
  return mutateQueue(ws, (q) => setCandidateSuggestion(q, cid, suggestion, new Date().toISOString()));
}

/** Several suggestions in one write. Returns { applied, errors: [{ cid, error }] }; a bad entry does not stop the rest. */
export function suggestCandidates(ws, entries, { by } = {}) {
  return mutateQueue(ws, (q) => suggestAll(q, entries, by, setCandidateSuggestion));
}

/** Set a lesson's last_verified to today. */
export function verifyLesson(ws, id) {
  const file = path.join(ws, LESSONS_DIR, id, "README.md");
  if (!fs.existsSync(file)) throw new Error(`no lesson "${id}"`);
  editFrontmatter(file, (doc) => doc.set("last_verified", today()));
  return { lesson: id };
}

// ------------------------------------------------------------------ escalation

/**
 * How a lesson is delivered, from weakest to strongest:
 *   1 indexed only (no trigger), 2 prompt trigger, 3 tool trigger, 4 always on, 5 guard.
 */
export const RUNGS = { 1: "indexed only", 2: "prompt trigger", 3: "tool trigger", 4: "always on", 5: "guard (the tool call is gated)" };

export function rungOf(lesson) {
  if (lesson.guard) return 5;
  if (lesson.always) return 4;
  if (lesson.triggers.tools.length) return 3;
  if (lesson.triggers.prompt.length) return 2;
  return 1;
}

/**
 * Per-lesson recurrence counts since the last escalation, and the proposal that follows:
 *   - it recurred after it was injected: the delivery is too weak, go one rung up;
 *   - it recurred twice without being injected: its triggers miss, add or widen them.
 * `auto` marks the proposals the dashboard can apply in one click (always on, guard).
 */
export function escalationReport(ws, { lessons = loadLessons(ws).lessons, queue = readQueue(ws) } = {}) {
  const out = [];
  for (const l of lessons) {
    if (l.status !== "active") continue;
    // Only recurrences taken in after the last escalation count against the new rung.
    const since = queue.escalations[l.id]?.at ?? "";
    const recs = (queue.recurrences[l.id] ?? []).filter((r) => !since || (r.recordedAt ?? r.date ?? "") > since);
    if (!recs.length) continue;
    const afterFire = recs.filter((r) => r.fired === true).length;
    const unfired = recs.filter((r) => r.fired === false).length;
    const unknown = recs.length - afterFire - unfired;
    const rung = rungOf(l);
    let proposal = null;
    const injectedReason = `recurred ${afterFire} time(s) after it was injected: the reminder alone is not enough`;
    if (afterFire >= 1 && rung <= 3) {
      proposal = { next: 4, reason: injectedReason, auto: true };
    } else if (afterFire >= 1 && rung === 4) {
      proposal = l.triggers.tools.length
        ? { next: 5, reason: injectedReason, auto: true }
        : { next: 3, reason: `${injectedReason}; a guard needs a tool trigger first`, auto: false };
    } else if (unfired + unknown >= 2 && rung < 3) {
      proposal = { next: rung + 1, reason: `recurred ${unfired + unknown} time(s) without being injected: add ${rung === 1 ? "prompt keywords" : "a tool trigger"}`, auto: false };
    }
    out.push({ lesson: l.id, title: l.title, rung, recurrences: recs.length, afterFire, unfired, unknown, last: recs.map((r) => r.date).filter(Boolean).sort().at(-1) ?? null, proposal });
  }
  return out.sort((a, b) => b.afterFire - a.afterFire || b.recurrences - a.recurrences);
}

/** Apply an escalation that needs no new triggers: 4 sets always: true, 5 sets guard: ask. */
/** The activation record an escalation to rung `next` turns `record` into. */
export function escalatedRecord(record, next) {
  return next === 4 ? { ...record, always: true } : next === 5 ? { ...record, guard: "ask" } : record;
}

/**
 * Apply an escalation. With `expectedDigest` (the dashboard passes the digest of
 * the lesson the person saw) it refuses with ActivationError("stale") and writes
 * nothing when the file's activation fields are no longer those, so a concurrent
 * edit is never carried into an approval along with the escalation.
 */
export function applyEscalation(ws, id, next, { expectedDigest } = {}) {
  const lesson = loadLessons(ws, { useCache: false }).lessons.find((l) => l.id === id);
  if (!lesson) throw new Error(`no lesson "${id}"`);
  if (next !== 4 && next !== 5) throw new Error("only rungs 4 (always on) and 5 (guard) are applied automatically; add triggers by editing the lesson");
  if (next === 5 && !lesson.triggers.tools.length) throw new Error("a guard needs triggers.tools");
  const stale = () => new ActivationError("stale", "The lesson changed since this page was loaded; reload it before escalating.");
  const after = editFrontmatter(path.join(ws, LESSONS_DIR, id, "README.md"), (doc) => {
    // Checked on the text this edit is made from, so an edit that landed since the page was
    // loaded is never merged into the escalation (and so never approved with it).
    if (expectedDigest !== undefined) {
      let seen = null;
      try {
        seen = recordDigest(activationRecord(doc.toJS()));
      } catch {
        /* does not hold up: stale */
      }
      if (seen !== expectedDigest) throw stale();
    }
    if (next === 4) doc.set("always", true);
    else doc.set("guard", "ask");
    doc.set("last_verified", today());
  });
  mutateQueue(ws, (q) => {
    q.escalations[id] = { rung: next, at: new Date().toISOString() };
  });
  // The activation digest of what was written: the dashboard approves exactly this.
  return { lesson: id, rung: next, digest: recordDigest(activationRecord(after)) };
}

/** Injections per lesson over the last `days`, from the fire log. */
export function fireCounts(ws, days = 14) {
  const counts = {};
  for (const e of readFireLog(ws, { sinceMs: Date.now() - days * 86_400_000 })) counts[e.lesson] = (counts[e.lesson] ?? 0) + 1;
  return counts;
}
