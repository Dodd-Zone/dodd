// The loader of the Lessons list, in the order it is shown: what waits for you, then the lessons whose problem came back.
// Pinned by scripts/lessons-read.selftest.ts.

import { readLessonList, type LessonList, type LessonState, type ListedLesson } from "@/lib/data/lesson-list";
import { pageLoader } from "./page-view";

export type { LessonState, ListedLesson };
export interface LessonsPage extends Pick<LessonList, "waiting" | "intake" | "activation"> {
  rows: ListedLesson[];
}

const ORDER: LessonState[] = ["waiting", "recurring", "working", "unused", "unknown", "inactive"];

export const loadLessonsPage = pageLoader("Lessons", { rows: [], waiting: { candidates: null, approvals: [] }, intake: [], activation: "ok" } as LessonsPage, () => {
  const { lessons, unreadable, waiting, intake, activation } = readLessonList();
  const rows = lessons.sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || (b.last ?? "").localeCompare(a.last ?? "") || a.id.localeCompare(b.id));
  return {
    rows, waiting, intake, activation, partial: unreadable,
    counts: { lessons: rows.length, deliveries: rows.some((r) => r.deliveries === null) ? null : rows.reduce((n, r) => n + r.deliveries!, 0) },
  };
});
