// The proposal queue: improvement ideas from sessions, waiting for a person to decide
// where they go. Machine state in <workspace>/.dodd/proposals/queue.json.
// Core docs/shipping.md, "Ideas from sessions".
//
// Sources (proposals-intake job, or proposals.mjs intake):
//   - improvement-candidates blocks in interaction logs and improvement reports;
//   - with --backfill, once: the "Jarvis/Dodd Improvements" bullets of older summaries.
// A source that raises an idea it raised before (the same title, its text edited since)
// adds nothing: the item keeps its status and wording and intake counts a mention. The
// same idea from another source is a separate item with a possible-duplicate hint.
//
// At most maxNewProposalsPerWeek new ideas are offered in any 7 days, as for lesson candidates
// (queue-state.mjs, admit). The others are held back (status "deferred") until a place is free;
// none is dropped, and whoever makes one is told (heldBackLines, newIdeasHeldBack).
//
// Decisions (Review in the dashboard, proposals.mjs): a core proposal opens an issue on the
// core repo (after the leak scan of its text: refused on a work install, a warning to
// confirm elsewhere), a local one becomes a task, a knowledge one goes to the lesson
// queue; or merge into another item, or reject. "done" records an idea that is already
// built (from pending, or after its issue or task). Nothing here posts on its own: the
// caller passes the GitHub runner and the text scanner.
//
// A suggestion (dodd:improve, proposals.mjs suggest) is advice next to an item: the
// action it recommends, a target, and why. It changes nothing until a person decides.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { stateDirOf } from "./names.mjs";
import { extractImprovements, intakeProblems, listLogs, parseLog } from "./logs.mjs";
import { localDate } from "../../core-lib/src/local-date.mjs";
import { INTAKE_MAX_NEW_PER_WEEK, INTAKE_WINDOW_DAYS, admit, beginIdentityIntake, draftDigest, heldOrder, placesFrom, readQueueState, sourceCandidate, withQueueLock } from "./queue-state.mjs";
import { addCandidate, listReports, listSessionReports } from "./queue.mjs";
import { listSessionFolders } from "./session-roots.mjs";
import { NOTE_MAX, keepChangesAsked, ownerNote, putChangesAsked, takenBy } from "./owner-notes.mjs";
import { ShownStateError, assertShown, assertTarget } from "./shown-state.mjs";
import { writeFileAtomic } from "./store.mjs";
import { clip, suggestAll } from "./small.mjs";

/** owner/name from a git remote URL (https or ssh), or null. */
export { repoFromRemoteUrl as repoFromRemote } from "../../core-lib/src/repo-url.mjs";

const VERSION = 1;
/** What a suggestion can recommend for a proposal ("keep": leave it waiting, with a note on what decides it). */
export const PROPOSAL_SUGGESTIONS = ["done", "merge", "issue", "task", "lesson", "reject", "keep"];
// Items still open: waiting, or sent to an issue or a task that may not be built yet.
const OPEN = new Set(["pending", "issue", "task"]);
const queueFile = (ws) => path.join(stateDirOf(ws), "proposals", "queue.json");

export function readProposals(ws) {
  return readQueueState(queueFile(ws), VERSION, () => ({ version: VERSION, seen: {}, items: [], backfilled: null }));
}

function mutate(ws, fn, { waitMs } = {}) {
  return withQueueLock(queueFile(ws), () => {
    const q = readProposals(ws);
    const r = fn(q);
    q.version = VERSION;
    q.updated = new Date().toISOString();
    writeFileAtomic(queueFile(ws), JSON.stringify(q, null, 1));
    return r;
  }, { waitMs });
}

/** The words of a title, for spotting the same idea twice. */
export function ideaKey(title) {
  return String(title)
    .toLowerCase()
    .replace(/[`*_"'()[\]]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOP.has(w))
    .slice(0, 8)
    .join(" ");
}
const STOP = new Set(["the", "and", "for", "with", "into", "from", "that", "this", "should", "could", "would", "add", "make", "use", "new"]);

/** A title with case, punctuation and spacing removed: the same title written twice is one idea. */
const titleKey = (title) => String(title ?? "").normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Items one intake run has already matched or added, so one source's drafts each claim a different item. */
const CLAIMED = Symbol("claimed this run");

/**
 * Add one idea. Returns "added" | "mention" | "seen".
 * An idea is known by its source and title, whatever its status and however its text was edited since:
 * the same source and title as an existing item never creates, reopens or revises an item. The same
 * draft is "seen"; an edited one is a "mention" (counted, nothing written: an edit is not another session).
 * Each item answers for one draft per run: a source with two ideas under the same title keeps two items.
 */
function push(q, { cid, source, draft, now }) {
  const claimed = (q[CLAIMED] ??= new Set());
  const title = titleKey(draft.title);
  const known = title ? q.items.filter((i) => !claimed.has(i) && i.source?.kind === source.kind && i.source?.path === source.path && titleKey(i.draft?.title) === title) : [];
  if (known.length) {
    const digest = draftDigest(draft);
    const exact = known.find((i) => draftDigest(i.draft) === digest);
    if (exact) exact.sourceDigest = digest; // Adopt legacy position-based items in place.
    claimed.add(exact ?? known[0]);
    return exact ? "seen" : "mention";
  }
  // Every same-title item of this source is claimed by now, so a new draft here is a twin, not a
  // revision: keep sourceCandidate from marking an unrelated (maybe decided) idea as superseded.
  const sameTitle = q.items.filter((i) => i.source?.kind === source.kind && i.source?.path === source.path && i.draft?.title === draft.title).at(-1);
  const priorSupersededBy = sameTitle?.supersededBy;
  const incoming = sourceCandidate(q, { source, draft, status: "deferred", now });
  if (incoming.item?.revises) {
    if (sameTitle && sameTitle.supersededBy === incoming.cid) {
      if (priorSupersededBy === undefined) delete sameTitle.supersededBy;
      else sameTitle.supersededBy = priorSupersededBy;
    }
    delete incoming.item.revises;
  }
  if (incoming.existing) {
    claimed.add(incoming.existing);
    return "seen";
  }
  const key = ideaKey(draft.title);
  const possibleDuplicates = key ? q.items.filter((i) => i.key === key).map((i) => i.cid) : [];
  const item = { ...incoming.item, key, mentions: [], ...(possibleDuplicates.length ? { possibleDuplicates } : {}) };
  q.items.push(item);
  claimed.add(item);
  return "added";
}

/**
 * One source's ideas, the unchanged ones first: they claim their own items, so a new or edited draft placed
 * above an unchanged one under the same title never takes its item (and is never lost as a mention).
 */
function unchangedFirst(q, { kind, path: rel }, ideas) {
  const known = new Set(q.items.filter((i) => i.source?.kind === kind && i.source?.path === rel).map((i) => draftDigest(i.draft)));
  const isUnchanged = (c) => known.has(draftDigest(c.draft));
  return [...ideas.filter(isUnchanged), ...ideas.filter((c) => !isUnchanged(c))];
}

/** Top-level bullets under "## Jarvis Improvements" / "## Dodd Improvements" in a summary. */
export function summaryImprovements(text) {
  const m = /^##\s+(?:Jarvis|Dodd)\s+Improvements\s*$([\s\S]*?)(?=^##\s|(?![\s\S]))/im.exec(text);
  if (!m) return [];
  const out = [];
  for (const line of m[1].split(/\r?\n/)) {
    const b = /^[-*][ \t]+(\S.*)$/.exec(line);
    if (!b) continue;
    const t = b[1].trim();
    let bold = /^\*\*(.+?)\*\*\s*(?:[-:—–]\s*)?(.*)$/.exec(t);
    // "**Candidate skill:** the idea": a label, not a title; the idea is what follows.
    if (bold && /:\s*$/.test(bold[1]) && bold[2]) bold = null;
    const plain = t.replace(/^\*\*[^*]+:\s*\*\*\s*/, "");
    const title = (bold ? bold[1] : plain.split(/[.;—–]\s|:\s/)[0]).replace(/[`*]/g, "").trim().slice(0, 160);
    const summary = (bold && bold[2] ? bold[2] : plain).replace(/\*\*/g, "").trim().slice(0, 600);
    if (title && summary) out.push({ title, summary });
  }
  return out;
}

function listSummaries(ws) {
  const seen = new Set();
  return listLogs(ws)
    .map((l) => ({ ...l, file: path.join(path.dirname(l.file), "summary.md"), rel: l.rel.replace(/interaction-log\.md$/, "summary.md") }))
    .concat(listSessionDirsWithoutLog(ws))
    .filter((s) => fs.existsSync(s.file))
    // A lean (schema 3) summary is both a log and a folder without interaction-log.md: read it once.
    .filter((s) => !seen.has(s.rel) && seen.add(s.rel));
}

// listLogs sees sessions with an interaction log or a lean summary; older sessions may have a plain summary only.
function listSessionDirsWithoutLog(ws) {
  return listSessionFolders(path.join(ws, "content"))
    .filter((s) => !fs.existsSync(path.join(s.abs, "interaction-log.md")))
    .map((s) => ({ file: path.join(s.abs, "summary.md"), rel: `${s.rel}/summary.md`, mission: s.parent.slug, session: s.name }));
}

/** The limit in force: what the caller passes, else what the last intake run recorded, else the default. */
const limitOf = (q, given) => given ?? q.intake?.maxNewPerWeek ?? INTAKE_MAX_NEW_PER_WEEK;

const offer = (item, now) => Object.assign(item, { status: "pending", admittedAt: new Date(now).toISOString() });

const limitWords = (max) => `over this week's limit (${max} new in any ${INTAKE_WINDOW_DAYS} days)`;
const untilWords = (at) => (Number.isFinite(at) ? `until ${localDate(new Date(at))} at the earliest` : "until the limit is raised (maxNewProposalsPerWeek is 0)");

/** The held back ideas in the order they are offered, each with `until`: when it gets a place at the earliest, in words. */
export function heldProposals(q, { now = Date.now(), maxNewPerWeek } = {}) {
  const held = heldOrder(q.items), from = placesFrom(q.items, held.length, { now, max: limitOf(q, maxNewPerWeek) });
  return held.map((item, i) => ({ item, until: untilWords(from[i]) }));
}

/** What to tell whoever ran the intake: one line for each idea of that run that wasn't offered. */
export const heldBackLines = (counts) =>
  counts.heldNew.map((h) => `not offered yet, ${limitWords(counts.maxNewPerWeek)}: "${h.title}". It is held back ${h.until}. Offer it now with: proposals.mjs admit ${h.cid}`);

/**
 * What to tell an agent whose log (`rel`, under content/) was just written: how many of its ideas the
 * intake will hold back, why and until when. null: none. Ideas in logs the intake hasn't read yet aren't counted.
 */
export function newIdeasHeldBack(ws, rel, parsed, { now = Date.now() } = {}) {
  const q = readProposals(ws), max = limitOf(q);
  const known = new Set(q.items.filter((i) => i.source.path === rel).map((i) => titleKey(i.draft.title)));
  const fresh = extractImprovements(parsed).filter((c) => !known.has(titleKey(c.draft.title)));
  const ahead = heldOrder(q.items).length;
  const late = placesFrom(q.items, ahead + fresh.length, { now, max }).slice(ahead).filter((at) => at > now);
  if (!late.length) return null;
  return `${late.length} of the ${fresh.length} new improvement-candidates in this log ${late.length === 1 ? "is" : "are"} ${limitWords(max)}: held back, not lost, ${untilWords(late[0])}. Don't write ${late.length === 1 ? "it" : "them"} again; tell the user`;
}

/** Offer one held back idea now, over the weekly limit (the owner's override). It counts in the window. */
export function admitProposal(ws, cid, { now = Date.now() } = {}) {
  return mutate(ws, (q) => {
    const item = find(q, cid);
    if (item.status !== "deferred") throw new Error(`proposal ${cid} is already ${item.status}`);
    return offer(item, now);
  });
}

/**
 * Read new improvement-candidates from logs and reports into the queue. `backfill` also
 * reads the prose bullets of every summary, once (it records that it ran). `openIssues`
 * (titles of open proposal issues, best effort) marks ideas already proposed. New ideas over
 * the weekly limit are held back: `held` counts all of them, `heldNew` names those of this run.
 */
export function runProposalsIntake(ws, { backfill = false, openIssues = null, now = Date.now(), maxNewPerWeek: given } = {}) {
  const counts = { read: 0, added: 0, mentions: 0, fromSummaries: 0, offered: 0, held: 0, heldNew: [], maxNewPerWeek: 0, errors: [] };
  const issueKeys = new Map((openIssues ?? []).map((i) => [ideaKey(i.title), i]));
  mutate(ws, (q) => {
    const maxNewPerWeek = limitOf(q, given), before = new Set(q.items.map((i) => i.cid));
    beginIdentityIntake(q);
    // Oldest first, so an idea keeps the wording of the session that first raised it.
    const sources = [
      ...listLogs(ws).reverse().map((l) => ({ ...l, kind: "log" })),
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
        counts.read++;
        parsed = parseLog(text);
      } catch {
        counts.errors.push({ path: src.rel, error: "Could not read source" });
        continue;
      }
      const errors = intakeProblems(parsed, "proposal");
      for (const error of errors) counts.errors.push({ path: src.rel, error });
      const date = String(parsed.frontmatter.date ?? "").slice(0, 10) || null;
      const source = { kind: src.kind, path: src.rel, session: src.session ?? null, date };
      for (const c of unchangedFirst(q, source, extractImprovements(parsed))) {
        const r = push(q, { cid: `${src.kind}:${src.rel}#${c.key}`, source, draft: c.draft, now });
        if (r === "added") counts.added++;
        if (r === "mention") counts.mentions++;
      }
      if (!errors.length) {
        q.seen[src.rel] = src.mtimeMs;
        (q.sourceDigests ??= {})[src.rel] = digest;
      }
    }
    if (backfill && !q.backfilled) {
      let failed = false;
      for (const s of listSummaries(ws)) {
        let text;
        try {
          text = fs.readFileSync(s.file, "utf8");
        } catch {
          counts.errors.push({ path: s.rel, error: "Could not read summary for backfill" });
          failed = true;
          continue;
        }
        const date = /^date:\s*['"]?(\d{4}-\d{2}-\d{2})/m.exec(text)?.[1] ?? s.session?.slice(0, 10) ?? null;
        const source = { kind: "summary", path: s.rel, session: s.session ?? null, date };
        // An earlier run that failed part-way may have read this summary already.
        const ideas = summaryImprovements(text).map((b, i) => ({ key: i, draft: { ...b, layer: "unsure", evidence: [] } }));
        for (const c of unchangedFirst(q, source, ideas)) {
          const r = push(q, { cid: `summary:${s.rel}#${c.key}`, source, draft: c.draft, now });
          if (r === "added") counts.added++, counts.fromSummaries++;
          if (r === "mention") counts.mentions++;
        }
      }
      if (!failed) q.backfilled = new Date().toISOString();
    }
    const offered = admit(q.items, { now, max: maxNewPerWeek });
    for (const item of offered) offer(item, now);
    const held = heldProposals(q, { now, maxNewPerWeek });
    const heldNew = held.filter((h) => !before.has(h.item.cid)).map((h) => ({ cid: h.item.cid, title: h.item.draft.title, until: h.until }));
    Object.assign(counts, { offered: offered.length, held: held.length, heldNew, maxNewPerWeek });
    const lookup = { ...(openIssues?.lookup ?? { status: openIssues ? "ok" : "skipped", at: new Date().toISOString() }) };
    lookup.lastSuccessAt = lookup.status === "ok" ? lookup.at : q.issueLookup?.lastSuccessAt;
    q.issueLookup = lookup;
    if (lookup.status === "error") counts.errors.push({ path: "GitHub proposal issues", error: lookup.error });
    for (const item of q.items) {
      if (item.status !== "pending") continue;
      item.issueLookup = lookup;
      if (lookup.status !== "ok") continue; // Preserve last-known hints on outage.
      const hit = issueKeys.get(item.key);
      if (hit) item.openIssue = hit.url ?? `#${hit.number}`;
      else delete item.openIssue;
    }
    q.intake = { at: new Date().toISOString(), errors: counts.errors, maxNewPerWeek };
  });
  return counts;
}

// `expected` in the decisions below: the idea's shownDigest; when the stored one differs, nothing
// is written (shown-state.mjs).
function find(q, cid, expected) {
  const item = q.items.find((i) => i.cid === cid);
  assertShown("proposal", item, expected);
  if (!item) throw new Error(`no proposal ${cid}`);
  return item;
}

function pendingIdea(q, cid, expected) {
  const item = find(q, cid, expected);
  if (item.status !== "pending") throw new Error(`proposal ${cid} is already ${item.status}`);
  return item;
}

/** `outcome`: what to record, or a function that makes it from the stored idea, in the queue's lock. */
function decide(ws, cid, status, outcome = {}, { expected, decidedBy, waitMs } = {}) {
  const by = takenBy(decidedBy);
  return mutate(ws, (q) => {
    const item = pendingIdea(q, cid, expected);
    const result = typeof outcome === "function" ? outcome(item) : outcome;
    item.status = status;
    item.decided = new Date().toISOString();
    item.outcome = result;
    Object.assign(item, by);
    delete item.suggestion;
    return item;
  }, { waitMs });
}

/** `note`: the owner's reason, kept in the outcome. `opts.decidedBy`: "me" only from the dashboard's own route, after its check. */
export function rejectProposal(ws, cid, note = "", opts = {}) {
  const reason = ownerNote(note, "reason");
  return decide(ws, cid, "rejected", reason ? { note: reason } : {}, opts);
}

/** The owner asks for changes to an idea that waits. It decides nothing: it waits as before. */
export function askProposalChanges(ws, cid, note, { expected } = {}) {
  return mutate(ws, (q) => {
    const item = pendingIdea(q, cid, expected);
    putChangesAsked("proposal", item, note);
    return item;
  });
}

/** Fold one item into another: its mentions (and itself) count for the target (`expectedInto`: the target's "proposal-target" digest). */
export function mergeProposal(ws, cid, into, { expected, expectedInto } = {}) {
  if (cid === into) throw new Error("cannot merge a proposal into itself");
  return mutate(ws, (q) => {
    const item = find(q, cid, expected);
    assertTarget("proposal-target", q.items.find((i) => i.cid === into), expectedInto);
    const target = find(q, into);
    if (item.status !== "pending") throw new Error(`proposal ${cid} is already ${item.status}`);
    keepChangesAsked("proposal", target, () => (target.mentions ??= []).push({ cid: item.cid, path: item.source.path, date: item.source.date ?? null }, ...(item.mentions ?? [])));
    item.status = "merged";
    item.decided = new Date().toISOString();
    item.outcome = { ref: into };
    delete item.suggestion;
    return target;
  });
}

/** Send a knowledge idea to the lesson queue (as a lesson candidate). Locks: this queue, then the lesson queue. */
export function proposalToLesson(ws, cid, edits = {}, opts = {}) {
  return decide(ws, cid, "lesson", (item) => {
    const title = (edits.title ?? item.draft.title).trim();
    let summary = (edits.summary ?? item.draft.summary).trim();
    if (summary.length > 240) summary = `${summary.slice(0, 237).trimEnd()}...`;
    const c = addCandidate(ws, { source: { kind: "proposal", path: item.source.path, session: item.source.session ?? null, date: item.source.date ?? null }, draft: { title, summary, category: "topic" }, why: "From an idea of a session" });
    return { ref: c.cid };
  }, opts);
}

/**
 * Record that a task was made for it. `task`: the id of a task that exists, or a function that
 * makes one from the stored idea and returns its id; it runs in the queue's lock, so the task
 * holds exactly the idea that was checked.
 */
export function proposalToTask(ws, cid, task, opts = {}) {
  return decide(ws, cid, "task", typeof task === "function" ? (item) => ({ ref: task(item) }) : { ref: task }, opts);
}

/**
 * Record that an idea is built: from pending, or after its issue or task. `ref` is where
 * it landed (a PR, a commit, a release, a file); `note` says how. An earlier ref (the
 * issue URL, the task id) is kept as `prev`. `expected` is the digest of an idea that waited
 * when it was shown, `expectedSent` ("sent-proposal") of one that had its issue or task.
 */
export function markProposalDone(ws, cid, { note = "", ref = "", expected, expectedSent } = {}) {
  return mutate(ws, (q) => {
    assertShown("sent-proposal", q.items.find((i) => i.cid === cid), expectedSent);
    const item = find(q, cid, expected);
    if (!OPEN.has(item.status)) throw new Error(`proposal ${cid} is already ${item.status}`);
    const prev = item.outcome?.ref;
    const outcome = { ref: clip(ref, 300) || prev, note: clip(note, NOTE_MAX), was: item.status !== "pending" ? item.status : undefined, prev: ref && prev && ref !== prev ? prev : undefined };
    item.outcome = Object.fromEntries(Object.entries(outcome).filter(([, v]) => v));
    item.status = "done";
    item.decided = new Date().toISOString();
    delete item.suggestion;
    return item;
  });
}

/** Problems with a suggestion for item `cid` in queue `q` (empty when it is fine). */
function suggestionErrors(q, cid, s) {
  if (!s || typeof s !== "object" || Array.isArray(s)) return ["a suggestion must be a mapping"];
  const errors = [];
  if (!PROPOSAL_SUGGESTIONS.includes(s.action)) errors.push(`action must be one of ${PROPOSAL_SUGGESTIONS.join(", ")}`);
  if (s.action === "merge") {
    if (!s.target) errors.push("a merge suggestion needs target (the proposal to merge into)");
    else if (s.target === cid) errors.push("cannot suggest merging a proposal into itself");
    else if (!q.items.some((i) => i.cid === s.target)) errors.push(`no proposal ${s.target} to merge into`);
  }
  if (!String(s.note ?? "").trim()) errors.push("note is required: why this action");
  return errors;
}

function setSuggestion(q, cid, s, at) {
  const item = find(q, cid);
  if (!OPEN.has(item.status)) throw new Error(`proposal ${cid} is already ${item.status}`);
  if (s === null) {
    delete item.suggestion;
    return item;
  }
  const errors = suggestionErrors(q, cid, s);
  if (errors.length) throw new Error(errors.join("; "));
  item.suggestion = Object.fromEntries(
    Object.entries({ action: s.action, target: s.target ? String(s.target) : undefined, note: clip(s.note, NOTE_MAX), by: s.by ? clip(s.by, 80) : undefined, at }).filter(([, v]) => v),
  );
  return item;
}

/** Put a suggestion next to one open item (null clears it). It decides nothing. */
export function suggestProposal(ws, cid, suggestion) {
  return mutate(ws, (q) => setSuggestion(q, cid, suggestion, new Date().toISOString()));
}

/**
 * Several suggestions in one write: [{ cid, action, target?, note, by? }] (action null
 * clears). Returns { applied, errors: [{ cid, error }] }; a bad entry does not stop the rest.
 */
export function suggestProposals(ws, entries, { by } = {}) {
  return mutate(ws, (q) => suggestAll(q, entries, by, setSuggestion));
}

/**
 * The issue text for a core proposal, in the shape of .github/ISSUE_TEMPLATE/proposal.md.
 * On a work install (`instanceKind: "work"`) it names no workspace paths: mission and
 * session names are that org's content, and the issue goes to the shared core repo.
 */
export function proposalIssue(item, { title, summary, instance, instanceKind = null } = {}) {
  const d = item.draft;
  const all = [item.source, ...(item.mentions ?? [])];
  const work = instanceKind === "work";
  const sources = work
    ? [`- ${all.length} session(s) between ${all.map((m) => m.date).filter(Boolean).sort()[0] ?? "?"} and ${all.map((m) => m.date).filter(Boolean).sort().pop() ?? "?"}; the session paths stay on that install.`]
    : all.map((m) => `- \`${m.path}\`${m.date ? ` (${m.date})` : ""}`);
  const ref = work ? `proposal ${crypto.createHash("sha256").update(item.cid).digest("hex").slice(0, 10)}` : `Proposals queue \`${item.cid}\``;
  return {
    title: (title ?? d.title).trim(),
    body: [
      "## Problem",
      "",
      (summary ?? d.summary).trim(),
      ...(d.detail ? ["", d.detail.trim()] : []),
      "",
      "## Evidence",
      "",
      ...(d.evidence?.length && !work ? d.evidence.map((e) => `- ${e}`) : []),
      `Raised in ${all.length} session(s)${work ? "" : " (paths are in the origin workspace)"}:`,
      ...sources,
      "",
      "## Layer",
      "",
      `Proposed as core (the session said: ${d.layer ?? "unsure"}). Check it against the "Where a change goes" table before building.`,
      "",
      "## Design",
      "",
      "To be written before building: what goes in the core, what stays local.",
      "",
      "## Workspace migration",
      "",
      "Unknown yet.",
      "",
      "## Origin",
      "",
      `${instance ? `Install \`${instance}\`, ` : ""}${ref}.`,
      "",
    ].join("\n"),
  };
}

/** SHA-256 of an issue as it would be posted: the preview gives it, and posting with `expectedText` posts only that text. */
export const issueDigest = ({ repo, title, body }) => crypto.createHash("sha256").update(JSON.stringify([repo, title, body])).digest("hex");

// A failure that says by itself that no issue was made: gh did not start or had no account to
// run as, or GitHub refused the request. After any other one the issue may exist.
const NOTHING_MADE = /\bENOENT\b|has no token for it|gh auth login|could not add label|Could not resolve to a Repository|has disabled issues|\bHTTP (401|403|404|410|422)\b/i;
const lookFor = (a) => `look at https://github.com/${a.repo}/issues for “${a.title}”`;

/**
 * An earlier try to post this idea that has no recorded result: its `attempt`, the page with the issues, and what to do first in words. null: there is none. An entry
 * that has lost its id or anything else is such a try too, under the id "unknown".
 */
export function unansweredPosting(item, repo) {
  if (!item.posting) return null;
  const a = { repo, title: item.draft.title, ...item.posting };
  const when = a.at ? ` (${String(a.at).slice(0, 16).replace("T", " ")} UTC)` : "";
  return { attempt: String(a.id || "unknown"), issues: `https://github.com/${a.repo}/issues`, words: `An attempt to post this idea${when} has no recorded result, so the issue may be on GitHub. Before you post it again, ${lookFor(a)}.` };
}

/** Throws while there is one, unless `again` is its id: the owner was asked about that one. */
function assertMayPost(item, repo, again) {
  const earlier = unansweredPosting(item, repo);
  if (!earlier || earlier.attempt === again) return;
  throw Object.assign(new Error(`${earlier.words} Nothing was posted now.`), { code: "POSTING_UNKNOWN", attempt: earlier.attempt });
}

/**
 * Open a GitHub issue for a core proposal and record it. The idea is read once: what is
 * compared with `expected` and `expectedText` is what is posted. The attempt is written to
 * the item (`posting`) before gh runs and goes when the issue is recorded or nothing was
 * made; while it stands, posting throws `code: "POSTING_UNKNOWN"` unless `again` is its
 * `attempt`. The lock isn't held while gh runs. `scan(text)` returns
 * { findings: number, lines: string[] } (the leak scan's --text rules); on a `work`
 * install any finding refuses, elsewhere it refuses unless `force`. `runGh(args)`
 * returns { status, stdout, stderr }.
 */
export function proposalToIssue(ws, cid, { repo, runGh, scan, instanceKind = null, force = false, title, summary, instance, expected, expectedText, again, waitMs } = {}) {
  if (!repo) throw new Error("no core repo to open the issue in (set modules.dodd-improve.config.proposalsRepo, or give the core an origin remote)");
  const stored = pendingIdea(readProposals(ws), cid, expected);
  assertMayPost(stored, repo, again);
  const issue = proposalIssue(stored, { title, summary, instance, instanceKind });
  if (expectedText !== undefined && issueDigest({ repo, ...issue }) !== expectedText) {
    throw new ShownStateError("changed", "The issue's text changed since the preview. Look at it again; nothing was posted.");
  }
  const s = scan(`${issue.title}\n\n${issue.body}`);
  if (s.findings) {
    const why = `the leak scan found ${s.findings} thing(s) in the issue text: ${s.lines.join("; ")}`;
    if (instanceKind === "work") throw new Error(`not posted: ${why}. This is a work install: rewrite the text without them.`);
    if (!force) throw new Error(`not posted: ${why}. Check them, then confirm to post anyway.`);
  }
  // On disk before gh is called: a crash, a lost answer or a failed record leaves word of it.
  const attempt = { id: crypto.randomUUID(), at: new Date().toISOString(), repo, title: issue.title };
  const earlier = mutate(ws, (q) => {
    const item = pendingIdea(q, cid, expected);
    assertMayPost(item, repo, again);
    const was = item.posting;
    item.posting = attempt;
    return was;
  }, { waitMs });
  let r = runGh(["issue", "create", "--repo", repo, "--title", issue.title, "--label", "proposal", "--body", issue.body]);
  // The label may not exist in the repo yet: try once without it.
  if (r.status !== 0 && /could not add label|label[^\n]*not found/i.test(`${r.stderr}`)) r = runGh(["issue", "create", "--repo", repo, "--title", issue.title, "--body", issue.body]);
  if (r.status !== 0) {
    const why = String(r.stderr || r.stdout).trim().split("\n")[0];
    if (!NOTHING_MADE.test(`${r.stderr}`)) throw new Error(`gh issue create failed: ${why}. The issue may have been made all the same: ${lookFor(attempt)} before you post it again.`);
    try {
      mutate(ws, (q) => {
        const item = q.items.find((i) => i.cid === cid);
        if (item?.posting?.id === attempt.id) item.posting = earlier; // an earlier unknown one stays
      }, { waitMs });
    } catch { /* the attempt stays, and the next press asks */ }
    throw new Error(`gh issue create failed: ${why}`);
  }
  const url = String(r.stdout).trim().split(/\s+/).find((w) => /^https?:\/\//.test(w)) ?? String(r.stdout).trim();
  try {
    return decide(ws, cid, "issue", (item) => {
      delete item.posting;
      return { ref: url };
    }, { waitMs });
  } catch (e) {
    throw new Error(`The issue was opened: ${url}. It could not be recorded here, so don't post it again. ${e.message}`);
  }
}

/** Titles of open proposal issues, for marking ideas already proposed. Best effort: [] when gh fails. */
export function openProposalIssues(repo, runGh) {
  const at = new Date().toISOString();
  if (!repo) return Object.assign([], { lookup: { status: "skipped", at, error: "No proposal repository configured" } });
  try {
    const r = runGh(["issue", "list", "--repo", repo, "--state", "open", "--limit", "200", "--json", "number,title,url"]);
    if (r.status !== 0) throw new Error("GitHub issue lookup failed; check authentication and connectivity");
    const list = JSON.parse(r.stdout);
    if (!Array.isArray(list) || list.some((i) => !i || typeof i.title !== "string" || typeof i.url !== "string")) throw new Error("GitHub issue lookup returned invalid data");
    return Object.assign(list, { lookup: { status: "ok", at } });
  } catch {
    return Object.assign([], { lookup: { status: "error", at, error: "GitHub issue lookup failed or returned invalid data; last-known hints retained" } });
  }
}
