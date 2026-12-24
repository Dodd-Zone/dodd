// The loaders of the Lessons page: the list in the order it is shown (what waits for you, then the lessons whose problem came back),
// and one lesson in full. Pinned by scripts/lessons-read.selftest.ts.

import type { CleanHtml } from "@dodd/ui/document/html";
import { lessonText, readLessonList, type Lesson, type LessonList, type LessonState, type ListedLesson } from "@/lib/data/lesson-list";
import { renderMarkdown } from "@/lib/markdown";
import { pageLoader } from "./page-view";
import { recordLoader } from "./record-view";

export type { LessonState, ListedLesson };
export interface LessonsPage extends Pick<LessonList, "waiting" | "intake" | "activation"> {
  rows: ListedLesson[];
}
export interface LessonRecord extends Lesson {
  /** What stands in its file, as it is now. `null`: nothing, or it can't be read, which `problem` and `waits` say. */
  text: CleanHtml | null;
  /** No session gets any lesson: the whole set waits for your approval. */
  paused: boolean;
}

const ORDER: LessonState[] = ["waiting", "recurring", "working", "unused", "unknown", "inactive"];

const listed = ({ id, title, summary, category, state, status, rung, deliveries, last, recurrences, waits, problem }: Lesson): ListedLesson =>
  ({ id, title, summary, category, state, status, rung, deliveries, last, recurrences, waits, problem });

export const loadLessonsPage = pageLoader("Lessons", { rows: [], waiting: { candidates: null, approvals: [] }, intake: [], activation: "ok" } as LessonsPage, () => {
  const { lessons, unreadable, waiting, intake, activation } = readLessonList();
  const rows = lessons.map(listed).sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || (b.last ?? "").localeCompare(a.last ?? "") || a.id.localeCompare(b.id));
  return {
    rows, waiting, intake, activation, partial: unreadable,
    counts: { lessons: rows.length, deliveries: rows.some((r) => r.deliveries === null) ? null : rows.reduce((n, r) => n + r.deliveries!, 0) },
  };
});

export const loadLesson = recordLoader<LessonRecord>("Lesson", async (id) => {
  const { lessons, unreadable, activation } = readLessonList();
  const lesson = lessons.find((l) => l.id === id);
  if (!lesson) {
    const own = unreadable.find((u) => u.item && u.name === id);
    if (own) throw new Error(own.reason);
    return null;
  }
  const text = lessonText(id);
  return { ...lesson, text: text === null ? null : renderMarkdown(text), paused: activation !== "ok", partial: unreadable.filter((u) => !u.item) };
});
