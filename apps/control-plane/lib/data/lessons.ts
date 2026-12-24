import "server-only";

// Lessons for the dashboard: the store, the queue, recurrences and escalation, fire
// counts and knowledge health, all from @dodd/lessons (the same code the plugin hooks
// and the lessons-intake job run). Read on every request: the files are small and the
// lesson index is cached by mtime in .dodd/lessons/index.json.

import {
  INTAKE_MAX_NEW_PER_WEEK,
  RUNGS,
  escalationReport,
  fireCounts,
  heldOrder,
  healthProblemCount,
  knowledgeHealth,
  loadLessons,
  pendingApprovals,
  currentSetPreview,
  currentLesson,
  parseFrontmatter,
  CANDIDATE_EXPIRY_DAYS,
  readQueue,
  rungOf,
  type ActivationStatus,
  type Escalation,
  type KnowledgeHealth,
  type Lesson,
  type LessonProblem,
  type PendingReview,
  type QueueItem,
  type IntakeStatus,
} from "@dodd/lessons";
import { WORKSPACE_ROOT } from "@/lib/config";
import { textOf } from "@/lib/data/doc-cache";
import { resolveWikiLink } from "@/lib/links";

export interface LessonRow extends Lesson {
  rung: number;
  rungLabel: string;
  fired14: number;
  recurrences: number;
}

export interface LessonsState {
  lessons: LessonRow[];
  problems: LessonProblem[];
  pending: QueueItem[];
  /** Collected but not offered yet (the weekly budget), in the order they are offered. */
  held: QueueItem[];
  /** How many new candidates are offered per week, as the last intake run was set. */
  maxNewPerWeek: number;
  decided: QueueItem[];
  escalations: Escalation[];
  firedTotal14: number;
  queueUpdated: string | null;
  intake?: IntakeStatus;
  /** Lesson changes waiting for approval in Review, and whether there is a baseline. */
  approvals: PendingReview[];
  /** The `sources:` of each pending change: from the current lesson file (what the digest covers), or for a removal the last approved lesson. */
  pendingSources: Record<string, unknown[]>;
  /** Days an untouched candidate waits before it expires (the queue's setting). */
  expiryDays: number;
  activation: ActivationStatus;
  /** With no approval (or a damaged one): the set "Approve current lessons" would approve, for the page to show. */
  currentSet: { source: "head" | "files"; approve: { id: string; title: string; digest: string; uncommitted: boolean }[]; notInGit: string[]; tooLarge: string[]; invalid: string[] } | null;
}

export function getLessonsState(): LessonsState {
  const { lessons, problems, activation } = loadLessons(WORKSPACE_ROOT);
  const queue = readQueue(WORKSPACE_ROOT);
  const fired = fireCounts(WORKSPACE_ROOT, 14);
  const rows: LessonRow[] = lessons.map((l) => ({
    ...l,
    rung: rungOf(l),
    rungLabel: RUNGS[rungOf(l)],
    fired14: fired[l.id] ?? 0,
    recurrences: queue.recurrences[l.id]?.length ?? 0,
  }));
  const approvals = pendingApprovals(WORKSPACE_ROOT);
  const pendingSources: Record<string, unknown[]> = {};
  for (const p of approvals) {
    const fm = p.kind === "removal" ? null : parseFrontmatter(currentLesson(WORKSPACE_ROOT, p.id).text ?? "");
    const listed = fm?.sources ?? (p.kind === "removal" ? rows.find((l) => l.id === p.id)?.sources : undefined);
    pendingSources[p.id] = Array.isArray(listed) ? listed : [];
  }
  return {
    lessons: rows.sort((a, b) => a.id.localeCompare(b.id)),
    problems,
    pending: queue.items.filter((i) => i.status === "pending").sort((a, b) => b.created.localeCompare(a.created)),
    held: heldOrder(queue.items),
    maxNewPerWeek: queue.intake?.maxNewPerWeek ?? INTAKE_MAX_NEW_PER_WEEK,
    decided: queue.items.filter((i) => i.status !== "pending" && i.status !== "deferred").sort((a, b) => (b.decidedAt ?? "").localeCompare(a.decidedAt ?? "")).slice(0, 30),
    escalations: escalationReport(WORKSPACE_ROOT, { lessons, queue }),
    firedTotal14: Object.values(fired).reduce((s, n) => s + n, 0),
    queueUpdated: queue.updated ?? null,
    intake: queue.intake,
    approvals,
    pendingSources,
    expiryDays: queue.intake?.expiryDays ?? CANDIDATE_EXPIRY_DAYS,
    activation,
    currentSet: activation.status === "ok" ? null : (({ texts: _texts, ...shown }) => shown)(currentSetPreview(WORKSPACE_ROOT)),
  };
}

/** Knowledge health, with wiki-links in `sources:` resolved through the Library's own index, and the documents that are read already. */
export function getKnowledgeHealth(): { report: KnowledgeHealth; count: number } {
  const report = knowledgeHealth(WORKSPACE_ROOT, {
    linkExists: (name) => resolveWikiLink(name) !== null,
    readText: (file) => textOf(file),
  });
  return { report, count: healthProblemCount(report) };
}
