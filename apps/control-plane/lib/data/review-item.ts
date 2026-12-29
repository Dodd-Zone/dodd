import "server-only";

// One item of the Review page in full, for its panel: the item as the list has it, its whole text, what it rests on,
// its revision details and what it can be merged into. Like the list (lib/data/review-queue.ts) this file only reads,
// and the same self-test pins it. Only the store of the asked kind is read.

import fs from "node:fs";
import path from "node:path";
import { broadPrompts, currentLesson, entryProblem, lessonNames, LESSONS_DIR, parseFrontmatter, readActivationState, readProposals, readQueue, shownDigest, splitFrontmatter, type ActivationRecord, type ApprovalEntry } from "@dodd/lessons";
import { pendingGroups, sha256, type PendingGroup } from "@dodd/activation";
import { readDecisions } from "@dodd/tasks";
import { getFeedback } from "@dodd/tasks/feedback";
import { CONTENT_ROOT, STATE_ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { readArchive } from "@/lib/data/inbound-archive";
import { getProposalsState } from "@/lib/data/proposals";
import { candidateAsked, commandLines, ideaAsked } from "@/lib/data/review-asked";
import { lessonTarget, readStores, sessionOf, sessionRef, type ReviewStores } from "@/lib/data/review-queue";
import { workspaceTimeZone } from "@/lib/data/tasks";
import { feedbackView } from "@/lib/feedback-view";
import { repositoryRecord } from "@/lib/repository-record";
import { ADAPTERS, clean, parseReviewId, reviewItem, updateWaits, type ReviewAction, type ReviewEvidence, type ReviewFile, type ReviewItemView, type ReviewKind, type ReviewQueueItem, type ReviewRecord, type ReviewTarget, type UpdateRecord } from "@/lib/review-queue";
import { readStoredUpdate, readUpdate } from "@/lib/review-reader";
import { visible } from "@/lib/unseen";
import { dateInZone } from "@/lib/zone-time";

type Fact = [label: string, value: string | number | null | undefined | false];
interface Panel { summary?: (string | null | undefined)[]; evidence?: ReviewEvidence; facts?: { label: string; value: string | null; href?: string | null }[]; texts?: { label: string; value: string | null; code?: boolean }[]; revision: Fact[]; changes?: { label: string; before: string; after: string }[]; remark?: string; files?: ReviewFile[]; mergeTargets?: () => ReviewTarget[] }

/** These are decided in one store and wait again through another, so "decided" holds only when both were read. */
const WAITS_AGAIN: ReviewKind[] = ["lesson", "activation", "inbound"];

/** The records these reasons name by an id: the damage of another one says nothing about this one. */
const NAMED: Partial<Record<ReviewKind, RegExp>> = { question: /\bQ-/, feedback: /\bF-/ };

/** One waiting item by its address (`?item=`), or why there is none: decided, unknown, or in a store that can't be read. */
export async function loadReviewItem(id: string): Promise<ReviewItemView> {
  const parsed = parseReviewId(id);
  if (!parsed) return { status: "unknown", id };
  const { kind, ref } = parsed, stores = await readStores(kind, kind === "update" ? { update: ref.slice(ref.indexOf("/") + 1) } : {});
  for (const record of stores.records) {
    if ((ADAPTERS[record.kind].id as (r: unknown) => string)(record.record) !== ref || (record.kind === "update" && !updateWaits(record.record.update))) continue;
    try {
      const item = reviewItem(record), edits = record.kind === "candidate" ? record.record.edits : [], shown = panel(record);
      if (!shown) return { status: "unread", id, reason: "It changed while it was read. Open it again." };
      if (item.suggested?.edits) item.suggested.edits = edits.map((e) => ({ ...e, value: visible(e.value) }));
      return waiting(item, shown, record);
    } catch {
      return { status: "unread", id, reason: "Its record is damaged, so it can't be shown." };
    }
  }
  const reasons = [...stores.notices.map((n) => `${n.title}. ${n.why} ${n.effect}`), ...stores.unread.filter((u) => u.source === kind && !(NAMED[kind]?.test(u.reason) && !u.reason.includes(ref))).map((u) => u.reason)];
  if (!reasons.length || !WAITS_AGAIN.includes(kind)) {
    try {
      const at = decidedAt(kind, ref, stores);
      if (at !== undefined) return { status: "decided", id, decidedAt: iso(at) };
    } catch { /* named in `unread` */ }
  }
  return reasons.length ? { status: "unread", id, reason: reasons.join(" ") } : { status: "unknown", id };
}

const iso = (v: string | null): string | null => { const ms = Date.parse(v ?? ""); return Number.isFinite(ms) ? new Date(ms).toISOString() : null; };
function waiting(item: ReviewQueueItem, p: Panel, { kind, record }: ReviewRecord): ReviewItemView {
  const actions = ADAPTERS[kind].actions as (r: unknown) => ReviewAction[];
  /** The words of the same action, asked for this target. */
  const effect = (target: ReviewTarget) => actions({ ...record, target }).find((a) => a.id === "merge")?.effect;
  const text = (p.summary ?? []).flatMap((s) => (s?.trim() ? [visible(s.trim())] : [])).join("\n\n");
  return {
    status: "waiting", item, summary: text || null, evidence: p.evidence ?? { references: [], sessions: [], said: [] },
    facts: (p.facts ?? []).flatMap(({ label, value, href }) => (value ? [{ label, value: visible(value), href: href ?? null }] : [])),
    texts: (p.texts ?? []).flatMap(({ label, value, code }) => (value ? [{ label, value: visible(value), code: code ?? false }] : [])),
    changes: (p.changes ?? []).map((c) => ({ label: c.label, before: visible(c.before), after: visible(c.after) })), remark: p.remark ?? null,
    revision: p.revision.flatMap(([label, value]) => (value === null || value === undefined || value === false || value === "" ? [] : [{ label, value: visible(String(value)) }])),
    files: p.files ?? [],
    mergeTargets: item.actions.some((a) => a.id === "merge") ? (p.mergeTargets?.() ?? []).map((t) => ({ ...t, title: clean(t.title), effect: effect(t) })).sort((a, b) => a.title.localeCompare(b.title)) : [],
  };
}

/** When the item was decided (null: the store keeps no time), or undefined when nothing says that it was. */
function decidedAt(kind: ReviewKind, ref: string, { shared }: ReviewStores): string | null | undefined {
  if (kind === "question") {
    const q = readDecisions(STATE_ROOT).decisions.find((d) => d.id === ref);
    return q && (q.withdrawn || q.answer) ? q.withdrawn?.at ?? q.answer?.at ?? null : undefined;
  }
  if (kind === "candidate") {
    const item = readQueue(WORKSPACE_ROOT).items.find((i) => i.cid === ref);
    return item && ["accepted", "merged", "rejected"].includes(item.status) ? item.decidedAt ?? null : undefined; // an expired one nobody decided
  }
  if (kind === "proposal") {
    const item = readProposals(WORKSPACE_ROOT).items.find((i) => i.cid === ref);
    // One that the weekly limit holds back ("deferred", not in the type) is not decided.
    return item && !["pending", "deferred"].includes(item.status) ? item.decided ?? null : undefined;
  }
  if (kind === "update") {
    const u = shared?.updates.find((x) => `${x.project}/${x.id}` === ref), at = ref.indexOf("/");
    if (u?.declined) return u.declined.at;
    try {
      // Its record says so whatever became of the files or of the project since.
      const { declined, receipt } = readStoredUpdate(WORKSPACE_ROOT, ref.slice(0, at), ref.slice(at + 1));
      return declined ? declined.at : receipt && receipt.status !== "intent" ? receipt.appliedAt ?? null : undefined;
    } catch {
      return u?.status === "applied" ? u.appliedAt ?? null : undefined;
    }
  }
  if (kind === "lesson") {
    const state = readActivationState(WORKSPACE_ROOT), entry = state.status === "ok" && Object.hasOwn(state.lessons, ref) ? state.lessons[ref] : undefined;
    return entry !== undefined && !entryProblem(entry) ? (entry as ApprovalEntry).approvedAt : undefined;
  }
  if (kind === "activation") {
    const group = ref.replace(/\|restore$/, ""), times = (shared?.activation?.receipts ?? []).filter((r) => r.group === group && (r.action === "restore") === (group !== ref)).map((r) => r.at);
    return times.sort().at(-1);
  }
  if (kind === "feedback") {
    // A rejected one is deleted, so nothing says that it was there.
    const report = getFeedback(STATE_ROOT, ref);
    return report?.by.who === "agent" && report.state === "kept" ? report.keptAt : undefined;
  }
  if (kind !== "inbound") return undefined;
  const at = ref.indexOf("/"), entry = readArchive()[`${ref.slice(0, at)}:${ref.slice(at + 1)}`];
  return entry ? entry.archivedAt : undefined;
}

const list = (values: unknown) => (Array.isArray(values) ? values.map(String).join(", ") : "");
/** The day in the workspace's time zone; a day written without a time stays as written. */
const day = (at: string | null | undefined) => {
  const moment = iso(at ?? null);
  return !moment ? undefined : /^\d{4}-\d{2}-\d{2}$/.test(at!) ? at! : dateInZone(moment, workspaceTimeZone());
};

/** What agents get of a lesson, and when, one fact each. */
const lessonFacts = (r: ActivationRecord): Record<string, string> => {
  const broad = broadPrompts(r.triggers.prompt ?? []);
  return {
    Title: r.title, Summary: r.summary, Status: r.status, "Replaced by": r.superseded_by ?? "", Category: r.category, Severity: r.severity,
    "Every session": r.always ? "yes" : "no",
    Guard: r.guard === "deny" ? "refuses matching tool calls" : r.guard === "ask" ? "asks before matching tool calls" : "",
    "Words in a message": list(r.triggers.prompt) + (broad.length ? ` (nearly every message has: ${list(broad)})` : ""),
    Tools: list(r.triggers.tools), "Tool input": list(r.triggers.input), Folders: list(r.triggers.cwd),
  };
};

/** A file of the content folder that is there now, by the path that a source wrote. Any other path stays a text. */
function reference(written: string): ReviewEvidence["references"][number] {
  const rel = path.posix.normalize(written.replaceAll("\\", "/").replace(/^content\//, "").replace(/#.*$/, ""));
  let there = false;
  try {
    if (/\.md$/i.test(rel) && !path.posix.isAbsolute(rel) && !/^(?:\.\.|[A-Za-z]:)/.test(rel)) {
      // The Library opens no file that a link puts outside of the folder.
      const file = fs.realpathSync(path.join(CONTENT_ROOT, rel));
      there = file.startsWith(fs.realpathSync(CONTENT_ROOT) + path.sep) && fs.statSync(file).isFile();
    }
  } catch { /* gone, or it can't be opened: a link would lead nowhere */ }
  return { path: visible(written), href: there ? `/library?${new URLSearchParams({ item: rel })}` : null };
}
/** The way to each file of an item that the Library can open now. */
const inLibrary = (paths: readonly string[]) => paths.flatMap((p) => { const { path: value, href } = reference(p); return href ? [{ label: "In the Library", value, href }] : []; });
/** One line of an idea's evidence that is a path, and not a sentence about something. */
const isPath = (s: string) => /^(?!https?:)[^\s]+\/[^\s]+\.\w{1,8}(?:#\S*)?$/i.test(s.trim());

/** Where a candidate, an idea or a lesson was seen: its sessions, any other file as a path, and what its source `said` beside them. */
function seenIn(sources: { path: string }[], said: string[] = []): ReviewEvidence {
  const references = new Map<string, ReviewEvidence["references"][number]>(), sessions = new Map<string, ReviewEvidence["sessions"][number]>();
  for (const { path: written } of sources) {
    const s = sessionRef(written.replaceAll("\\", "/"));
    if (s) sessions.set(s.ref, { ref: s.ref, label: clean(s.label), href: s.href });
    else references.set(written, reference(written));
  }
  return { references: [...references.values()], sessions: [...sessions.values()], said: said.map(visible) };
}

/** The update itself, because the list cuts its reason and has no text; null when it isn't what the item was made from any more. */
function updatePanel({ update: u }: UpdateRecord): Panel | null {
  const file = (f: { path: string; diff: ReturnType<typeof readStoredUpdate>["files"][number]["diff"] }, holds: ReviewFile["holds"]): ReviewFile => ({
    path: visible(f.path), line: f.diff.startLine, before: visible(f.diff.removed), proposed: visible(f.diff.added), cut: f.diff.truncated, fault: null, holds,
    note: !/\S/.test(f.diff.removed + f.diff.added) ? "Only blank lines change, or the line break at the end." : visible(f.diff.removed) === visible(f.diff.added) ? "Only line endings change." : null,
  });
  let reason: string, digest: string, files: ReviewFile[];
  if (u.declinable) {
    const stored = readStoredUpdate(WORKSPACE_ROOT, u.project, u.id);
    if (stored.digest !== u.declinable.digest || stored.declined || (stored.receipt?.status ?? null) !== (u.declinable.begun ? "intent" : null)) return null;
    ({ reason, digest } = stored);
    files = stored.files.map((f) => file(f, "unknown"));
  } else {
    const whole = readUpdate(WORKSPACE_ROOT, u.project, u.id);
    reason = whole.reason;
    digest = "files" in whole ? whole.revisionSetDigest : whole.nextDigest;
    files = ("files" in whole ? whole.files : [whole]).map((f) => file(f, f.currentDigest === f.baseDigest ? "before" : f.currentDigest === f.nextDigest ? "proposed" : "other"));
    if (digest !== u.review?.digest || whole.status !== u.status || files.some((f) => f.holds === "other") !== u.review.changedElsewhere) return null;
  }
  return { summary: [reason], files, facts: [{ label: "Shared with", value: u.review?.sharedWith?.join(", ") ?? null }, ...inLibrary(u.paths)], revision: [["Update", u.id], ["Proposed", day(u.createdAt)], [u.paths.length === 1 ? "File" : "Files", list(u.paths)], ["Shown as", digest]] };
}

/** Everything an approval of the group sends: the same here and there means the same texts. */
const bound = (g: PendingGroup) => JSON.stringify([g.current?.digest, g.approved?.digest, g.approved?.effectiveDigest, g.restore?.toRevision, g.restore?.targetDigest]);

/** A file shown whole, as it was approved and as it would be. `lost`: what was approved can't be read. */
function wholeFile(path: string, before: string | null, proposed: string | null, lost: boolean, fault: string | null = null): ReviewFile {
  const [was, will] = [before, proposed].map((text) => (text === null ? null : visible(text)));
  const note = was !== null && was === will ? "Only line endings change." : lost ? "The approved version can't be read, so all of it is shown as new." : null;
  return { path: visible(path), line: 1, before: was, proposed: will, holds: null, cut: false, fault, note: fault ? null : note };
}

/** The texts of a group, read again together with their digests; null when it isn't what the item was made from any more. */
function activationFiles(g: PendingGroup): ReviewFile[] | null {
  const now = pendingGroups(WORKSPACE_ROOT, { withText: true }).groups.find((x) => x.group === g.group && x.state === g.state);
  if (!now || bound(now) !== bound(g)) return null;
  const file = (path: string, before: string | null, proposed: string | null, fault: string | null = null) => wholeFile(path, before, proposed, now.state === "damaged", fault);
  if (now.commands) {
    const { approved, current } = now.commands;
    return approved.length || current.length ? [file("Commands", now.approved?.effectiveDigest ? commandLines(approved) : null, commandLines(current))] : [];
  }
  /** The text, only where it is exactly the file that is approved: bytes that are no text would be shown as another one. */
  const exact = (text: string | null | undefined, digest: string | null) => (typeof text === "string" && sha256(text) === digest ? text : null);
  return (now.members ?? []).filter((m) => m.change !== "same").map((m) => {
    const before = exact(m.approvedText, m.approvedSha256), proposed = exact(m.currentText, m.currentSha256);
    const fault = [
      m.change !== "added" && before === null ? "The approved version of this file can't be read." : null,
      m.change !== "removed" && proposed === null ? "This file can't be shown: it isn't text, or it is too large." : null,
    ].filter(Boolean).join(" ");
    return file(m.path, before, proposed, fault || null);
  });
}

function panel({ kind, record: r }: ReviewRecord): Panel | null {
  switch (kind) {
    case "question": {
      const q = r.question;
      return {
        summary: [q.context], facts: [{ label: "Task", value: r.taskTitle ?? null, href: r.askedBy.href }], revision: [["Question", q.id], ["Asked", day(q.created)], ["Answers go to", `${q.asked_by.kind} ${r.askedBy.label}`], ["Shown as", r.shown]],
        evidence: { said: [], references: (q.references ?? []).map((written) => reference(String(written))), sessions: (q.sessions ?? []).map((id) => sessionOf(String(id))).map(({ ref, label, href }) => ({ ref, label: clean(label), href })) },
      };
    }
    // It is answered on a page of its own (lib/pages/rounds.ts); here only its name can be opened.
    case "round": return { summary: [r.round.settles], revision: [["Round", r.round.id], ["Asked", day(r.round.created)]] };
    case "candidate": {
      const { id, fm, asked } = candidateAsked(r.item);
      return {
        summary: asked,
        evidence: seenIn([r.item.source, ...(r.item.evidence ?? []).map((e) => e.source)]),
        revision: [["Lesson", id], ...Object.entries(lessonFacts(fm as unknown as ActivationRecord)), ["Portable", fm.portable === true ? "yes" : null], ["Shown as", r.expected]],
        mergeTargets: () => lessonNames(WORKSPACE_ROOT).flatMap((name) => { const t = lessonTarget(name); return t && readable(name) ? [t] : []; }),
      };
    }
    case "lesson": {
      const { id, current, approved, changed, currentDigest, approvedAt } = r.review, now = current ?? approved, text = currentLesson(WORKSPACE_ROOT, id).text;
      // The approval keeps the file as it was approved, to show what changed.
      const state = approved && readActivationState(WORKSPACE_ROOT), kept = state && state.status === "ok" ? (state.lessons[id] as ApprovalEntry | undefined)?.text ?? null : null;
      const before = current && approved ? lessonFacts(approved) : {}, facts = now ? lessonFacts(now) : {}, file = `${LESSONS_DIR}/${id}/README.md`.replaceAll("\\", "/");
      // Of a removed lesson: the sources it was approved with.
      const listed = parseFrontmatter(text ?? kept ?? "")?.sources, sources = (Array.isArray(listed) ? listed : []).map((s: unknown) => (typeof s === "string" ? s : JSON.stringify(s)));
      return {
        summary: [now?.summary, text && splitFrontmatter(text)?.body], facts: inLibrary([file]),
        evidence: seenIn(sources.filter(isPath).map((s) => ({ path: s.trim() })), sources.filter((s) => !isPath(s))),
        changes: current && approved ? Object.entries(facts).flatMap(([label, after]) => (before[label] === after ? [] : [{ label, before: before[label] ?? "", after }])) : [],
        remark: current ? `Approval covers the lesson's fields. Agents read its text from the file, so a later change of the text alone doesn't wait here. To have it changed first, edit ${file} or ask an agent to: the new version then waits here.` : `To keep the lesson, put its file ${file} back or ask an agent to: it then no longer waits here.`,
        files: r.review.kind === "too-large" || (text === null && kept === null) ? [] : [wholeFile(file, kept, text, r.review.kind === "damaged")],
        revision: [
          ["Lesson", id], ["Changed", current && approved && list(changed)],
          ...Object.entries(facts).map(([label, value]): Fact => [label, label in before && before[label] !== value ? `${value || "none"} (approved: ${before[label] || "none"})` : value]),
          ["Problems", list(r.review.errors)], ["Last approved", day(approvedAt)], ["Shown as", currentDigest],
        ],
      };
    }
    case "update": return updatePanel(r);
    case "activation": {
      const g = r.group, own = g.kind === "check" ? "its commands" : "its files", files = activationFiles(g), commands = (c: { label: string; command: string }[]) => c.map((x) => `${x.label}: ${x.command}`).join("; ");
      return files && {
        files, remark: g.state === "restore" ? `It returns exactly as it was. To have something else, edit ${own} or ask an agent to: the new version then waits here.`
          : !g.current ? `To keep it, put ${own} back or ask an agent to.` : `To have it changed first, edit ${own} or ask an agent to: the new version then waits here.`,
        revision: [
          ["Name", g.group], ["Approved revision", g.approved?.revision], ["Last approved", day(g.approved?.approvedAt)], ["Returns to revision", g.restore?.toRevision],
          ...(["added", "changed", "removed"] as const).map((c): Fact => [`Files ${c}`, list(g.members?.filter((m) => m.change === c).map((m) => m.path))]),
          ["Commands", g.commands && commands(g.commands.current)], ["Approved commands", g.commands && commands(g.commands.approved)],
          ["Shown as", g.state === "restore" ? g.restore?.targetDigest : g.current?.digest],
        ],
      };
    }
    case "proposal": {
      const { item } = r, { layer } = item.draft, evidence = (item.draft.evidence ?? []).map(String), raised = 1 + (item.mentions?.length ?? 0);
      const similar = (item.possibleDuplicates ?? []).flatMap((cid) => getProposalsState().pending.find((i) => i.cid === cid && cid !== item.cid)?.draft.title ?? []);
      const { status: looked, lastSuccessAt } = item.issueLookup ?? {}, old = looked === "error" ? ` (as of ${day(lastSuccessAt) ?? "an earlier look"}; the last look at GitHub failed)` : "";
      return {
        summary: ideaAsked(item),
        evidence: seenIn([item.source, ...(item.mentions ?? []), ...evidence.filter(isPath).map((e) => ({ path: e.trim() }))], evidence.filter((e) => !isPath(e))),
        revision: [["Idea", item.cid], ["Layer", layer], ["Raised", raised === 1 ? "once" : `${raised} times`], ["Open issue with the same idea", item.openIssue && `${item.openIssue}${old}`], ["Similar ideas that wait", list(similar)], ["Shown as", r.expected]],
        mergeTargets: () => { const { pending, sent } = getProposalsState(); return [...pending, ...sent].filter((i) => i.cid !== item.cid).map((i) => ({ id: i.cid, title: i.draft.title, expected: shownDigest("proposal-target", i) })); },
      };
    }
    case "feedback": {
      const { id, at, image } = r.report;
      return {
        ...feedbackView(r.report),
        revision: [["Report", id], ["Written", day(at)], ["Picture", image && `${image.type}, ${image.bytes} bytes`], ["Shown as", r.expected]],
      };
    }
    default: {
      const place = repositoryRecord(r.key, r.type, r.url);
      return {
        facts: [
          { label: "Kind", value: place?.kind ?? null }, { label: "Repository", value: place?.repository ?? null }, { label: "Number", value: place?.number ?? null },
          { label: "Record", value: place || r.key === r.title ? null : r.key }, { label: "Address", value: r.url },
        ],
        revision: [["Source", r.sourceLabel], ["Record", r.key], ["Last activity", day(r.activityAt)]],
      };
    }
  }
}

/** Merge edits the frontmatter of the lesson's file, so one without it is no target. */
const readable = (id: string) => parseFrontmatter(currentLesson(WORKSPACE_ROOT, id).text ?? "") !== null;
