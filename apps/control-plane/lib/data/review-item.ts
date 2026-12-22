import "server-only";

// One item of the Review page in full, for its panel: the item as the list has it, its whole text, what it rests on,
// its revision details and what it can be merged into. Like the list (lib/data/review-queue.ts) this file only reads,
// and the same self-test pins it. Only the store of the asked kind is read.

import { broadPrompts, currentLesson, entryProblem, lessonFromCandidate, lessonNames, parseFrontmatter, readActivationState, readProposals, readQueue, shownDigest, splitFrontmatter, type ActivationRecord, type ApprovalEntry } from "@dodd/lessons";
import { readDecisions } from "@dodd/tasks";
import { STATE_ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { readArchive } from "@/lib/data/inbound-archive";
import { getProposalsState } from "@/lib/data/proposals";
import { lessonTarget, readStores, sessionOf, sessionRef, type ReviewStores } from "@/lib/data/review-queue";
import { isOpen } from "@/lib/review-index";
import { ADAPTERS, clean, parseReviewId, reviewItem, type ReviewEvidence, type ReviewItemView, type ReviewKind, type ReviewQueueItem, type ReviewRecord, type ReviewTarget } from "@/lib/review-queue";

type Fact = [label: string, value: string | number | null | undefined | false];
interface Panel { summary?: (string | null | undefined)[]; evidence?: ReviewEvidence; revision: Fact[]; mergeTargets?: () => ReviewTarget[] }

/** One waiting item by its address (`?item=`), or why there is none: decided, unknown, or in a store that can't be read. */
export async function loadReviewItem(id: string): Promise<ReviewItemView> {
  const parsed = parseReviewId(id);
  if (!parsed) return { status: "unknown", id };
  const { kind, ref } = parsed, stores = await readStores(kind);
  for (const record of stores.records) {
    if ((ADAPTERS[record.kind].id as (r: unknown) => string)(record.record) !== ref || (record.kind === "update" && !isOpen(record.record.update))) continue;
    try {
      const item = reviewItem(record), edits = record.kind === "candidate" ? record.record.edits : [];
      if (item.suggested?.edits) item.suggested.edits = edits.map((e) => ({ ...e, value: visible(e.value) }));
      return waiting(item, panel(record));
    } catch {
      return { status: "unread", id, reason: "Its record is damaged, so it can't be shown." };
    }
  }
  try {
    const at = decidedAt(kind, ref, stores);
    if (at !== undefined) return { status: "decided", id, decidedAt: iso(at) };
  } catch { /* named in `unread` */ }
  // A question is named by its id, so another one's damage says nothing about this one.
  const reasons = [...stores.notices.map((n) => `${n.title}. ${n.effect}`), ...stores.unread.filter((u) => u.source === kind && !(kind === "question" && /\bQ-/.test(u.reason) && !u.reason.includes(ref))).map((u) => u.reason)];
  return reasons.length ? { status: "unread", id, reason: reasons.join(" ") } : { status: "unknown", id };
}

const iso = (v: string | null): string | null => { const ms = Date.parse(v ?? ""); return Number.isFinite(ms) ? new Date(ms).toISOString() : null; };
/** The text as it is stored; what a reader couldn't see is written out, because the owner approves this text. */
const visible = (s: string) => s.replace(/\r\n?/g, "\n").replace(/(?![\n\t]|\p{Join_Control})[\p{Cc}\p{Cf}]/gu, (c) => `[U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}]`);

function waiting(item: ReviewQueueItem, p: Panel): ReviewItemView {
  const text = (p.summary ?? []).flatMap((s) => (s?.trim() ? [visible(s.trim())] : [])).join("\n\n");
  return {
    status: "waiting", item, summary: text || null, evidence: p.evidence ?? { references: [], sessions: [] },
    revision: p.revision.flatMap(([label, value]) => (value === null || value === undefined || value === false || value === "" ? [] : [{ label, value: visible(String(value)) }])),
    mergeTargets: item.actions.some((a) => a.id === "merge") ? (p.mergeTargets?.() ?? []).map((t) => ({ ...t, title: clean(t.title) })).sort((a, b) => a.title.localeCompare(b.title)) : [],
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
    return item && item.status !== "pending" ? item.decided ?? null : undefined;
  }
  if (kind === "update") {
    const u = shared?.updates.find((x) => `${x.project}/${x.id}` === ref);
    return u && (u.status === "applied" || u.receipt === "applied" || u.receipt === "reconciled") ? u.appliedAt ?? null : undefined;
  }
  if (kind === "lesson") {
    const state = readActivationState(WORKSPACE_ROOT), entry = state.status === "ok" && Object.hasOwn(state.lessons, ref) ? state.lessons[ref] : undefined;
    return entry !== undefined && !entryProblem(entry) ? (entry as ApprovalEntry).approvedAt : undefined;
  }
  if (kind === "activation") {
    const group = ref.replace(/\|restore$/, ""), times = (shared?.activation?.receipts ?? []).filter((r) => r.group === group && (r.action === "restore") === (group !== ref)).map((r) => r.at);
    return times.sort().at(-1);
  }
  if (kind !== "inbound") return undefined;
  const at = ref.indexOf("/"), entry = readArchive()[`${ref.slice(0, at)}:${ref.slice(at + 1)}`];
  return entry ? entry.archivedAt : undefined;
}

const list = (values: unknown) => (Array.isArray(values) ? values.map(String).join(", ") : "");
const day = (at: string | null | undefined) => iso(at ?? null)?.slice(0, 10);

/** What agents get of a lesson, and when, one fact each. */
const lessonFacts = (r: ActivationRecord): Record<string, string> => {
  const broad = broadPrompts(r.triggers.prompt ?? []);
  return {
    Summary: r.summary, Status: r.status, Category: r.category, Severity: r.severity,
    "Every session": r.always ? "yes" : "no",
    Guard: r.guard === "deny" ? "refuses matching tool calls" : r.guard === "ask" ? "asks before matching tool calls" : "",
    "Words in a message": list(r.triggers.prompt) + (broad.length ? ` (nearly every message has: ${list(broad)})` : ""),
    Tools: list(r.triggers.tools), "Tool input": list(r.triggers.input), Folders: list(r.triggers.cwd),
  };
};

/** Where a candidate or an idea was seen: its sessions, and any other file as a path. */
function seenIn(sources: { path: string }[]): ReviewEvidence {
  const references = new Map<string, { path: string }>(), sessions = new Map<string, ReviewEvidence["sessions"][number]>();
  for (const { path } of sources) {
    const s = sessionRef(path.replaceAll("\\", "/"));
    if (s) sessions.set(s.ref, { ref: s.ref, label: clean(s.label), href: s.href });
    else references.set(path, { path: visible(path) });
  }
  return { references: [...references.values()], sessions: [...sessions.values()] };
}

function panel({ kind, record: r }: ReviewRecord): Panel {
  switch (kind) {
    case "question": {
      const q = r.question;
      return {
        summary: [q.context], revision: [["Question", q.id], ["Asked", day(q.created)], ["Answers go to", `${q.asked_by.kind} ${r.askedBy.label}`], ["Shown as", r.shown]],
        evidence: { references: (q.references ?? []).map((path) => ({ path: visible(String(path)) })), sessions: (q.sessions ?? []).map((id) => sessionOf(String(id))).map(({ ref, label, href }) => ({ ref, label: clean(label), href })) },
      };
    }
    case "candidate": {
      // The lesson as Accept writes it, so nothing reaches agents that the owner couldn't read here.
      const { id, fm, body } = lessonFromCandidate(r.item), summary = String(fm.summary);
      return {
        summary: [body.includes(`\n\n${summary}\n`) ? null : summary, body],
        evidence: seenIn([r.item.source, ...(r.item.evidence ?? []).map((e) => e.source)]),
        revision: [["Lesson", id], ...Object.entries(lessonFacts(fm as unknown as ActivationRecord)), ["Portable", fm.portable === true ? "yes" : null], ["Shown as", r.expected]],
        mergeTargets: () => lessonNames(WORKSPACE_ROOT).flatMap((name) => { const t = lessonTarget(name); return t && readable(name) ? [t] : []; }),
      };
    }
    case "lesson": {
      const { id, current, approved, changed, currentDigest, approvedAt } = r.review, now = current ?? approved, text = currentLesson(WORKSPACE_ROOT, id).text;
      const before = current && approved ? lessonFacts(approved) : {}, facts = now ? lessonFacts(now) : {};
      return {
        summary: [now?.summary, text && splitFrontmatter(text)?.body],
        revision: [
          ["Lesson", id], ["Changed", current && approved && list(changed)],
          ...Object.entries(facts).map(([label, value]): Fact => [label, label in before && before[label] !== value ? `${value || "none"} (approved: ${before[label] || "none"})` : value]),
          ["Problems", list(r.review.errors)], ["Last approved", day(approvedAt)], ["Shown as", currentDigest],
        ],
      };
    }
    case "update": {
      const u = r.update;
      return { summary: [u.reason], revision: [["Update", u.id], ["Proposed", day(u.createdAt)], [u.paths.length === 1 ? "File" : "Files", list(u.paths)], ["Shown as", u.review?.digest]] };
    }
    case "activation": {
      const g = r.group, commands = (c: { label: string; command: string }[]) => c.map((x) => `${x.label}: ${x.command}`).join("; ");
      return {
        revision: [
          ["Name", g.group], ["Approved revision", g.approved?.revision], ["Last approved", day(g.approved?.approvedAt)], ["Returns to revision", g.restore?.toRevision],
          ...(["added", "changed", "removed"] as const).map((c): Fact => [`Files ${c}`, list(g.members?.filter((m) => m.change === c).map((m) => m.path))]),
          ["Commands", g.commands && commands(g.commands.current)], ["Approved commands", g.commands && commands(g.commands.approved)],
          ["Shown as", g.state === "restore" ? g.restore?.targetDigest : g.current?.digest],
        ],
      };
    }
    case "proposal": {
      const { item } = r, { summary, detail, evidence, layer } = item.draft;
      return {
        summary: [summary, detail, evidence?.length ? `## Evidence\n\n${evidence.map((e) => `- ${e}`).join("\n")}` : null],
        evidence: seenIn([item.source, ...(item.mentions ?? [])]),
        revision: [["Idea", item.cid], ["Layer", layer], ["Raised", `${1 + (item.mentions?.length ?? 0)} times`], ["Open issue with the same idea", item.openIssue], ["Shown as", r.expected]],
        mergeTargets: () => { const { pending, sent } = getProposalsState(); return [...pending, ...sent].filter((i) => i.cid !== item.cid).map((i) => ({ id: i.cid, title: i.draft.title, expected: shownDigest("proposal-target", i) })); },
      };
    }
    default: return { revision: [["Source", r.sourceLabel], ["Record", r.key], ["Last activity", day(r.activityAt)]] };
  }
}

/** Merge edits the frontmatter of the lesson's file, so one without it is no target. */
const readable = (id: string) => parseFrontmatter(currentLesson(WORKSPACE_ROOT, id).text ?? "") !== null;
