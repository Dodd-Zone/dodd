import "server-only";

// Lessons for the dashboard: the store, the queue, recurrences and escalation, fire
// counts and knowledge health, all from @dodd/lessons (the same code the plugin hooks
// and the lessons-intake job run). Read on every request: the files are small and the
// lesson index is cached by mtime in .dodd/lessons/index.json.

import {
  escalationReport,
  fireCounts,
  healthProblemCount,
  knowledgeHealth,
  loadLessons,
  pendingApprovals,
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
import { ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { textOf } from "@/lib/data/doc-cache";
import { resolveWikiLink } from "@/lib/links";

export interface LessonRow extends Lesson {
  rung: number;
  fired14: number;
  recurrences: number;
}

export interface LessonsState {
  lessons: LessonRow[];
  problems: LessonProblem[];
  pending: QueueItem[];
  decided: QueueItem[];
  escalations: Escalation[];
  intake?: IntakeStatus;
  /** Lesson changes waiting for approval in Review, and whether there is a baseline. */
  approvals: PendingReview[];
  activation: ActivationStatus;
}

export function getLessonsState(): LessonsState {
  const { lessons, problems, activation } = loadLessons(WORKSPACE_ROOT);
  const queue = readQueue(WORKSPACE_ROOT);
  const fired = fireCounts(WORKSPACE_ROOT, 14);
  const rows: LessonRow[] = lessons.map((l) => ({
    ...l,
    rung: rungOf(l),
    fired14: fired[l.id] ?? 0,
    recurrences: queue.recurrences[l.id]?.length ?? 0,
  }));
  const approvals = pendingApprovals(WORKSPACE_ROOT);
  return {
    lessons: rows.sort((a, b) => a.id.localeCompare(b.id)),
    problems,
    pending: queue.items.filter((i) => i.status === "pending").sort((a, b) => b.created.localeCompare(a.created)),
    decided: queue.items.filter((i) => i.status !== "pending" && i.status !== "deferred").sort((a, b) => (b.decidedAt ?? "").localeCompare(a.decidedAt ?? "")).slice(0, 30),
    escalations: escalationReport(WORKSPACE_ROOT, { lessons, queue }),
    intake: queue.intake,
    approvals,
    activation,
  };
}

/** Knowledge health, with wiki-links in `sources:` resolved through the Library's own index, and the documents that are read already. */
export function getKnowledgeHealth(): { report: KnowledgeHealth; count: number } {
  const report = knowledgeHealth(WORKSPACE_ROOT, {
    linkExists: (name) => resolveWikiLink(name) !== null,
    readText: (file) => textOf(file),
    core: ROOT,
  });
  return { report, count: healthProblemCount(report) };
}
