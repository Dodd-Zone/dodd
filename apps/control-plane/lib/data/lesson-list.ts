// The lessons as the Lessons page lists them: each one once, also the ones that no session gets because they wait for your approval, with
// how often sessions got it, how often its problem came back and what is wrong with its file. Each source is read once and nothing is
// written, the lesson index included. The candidate queue and the approvals have their own reader (lessons.ts).
// Pinned by scripts/lessons-read.selftest.ts.
import "server-only";
import fs from "node:fs";
import path from "node:path";
import {
  ID_RE, LESSONS_DIR as FOLDER, RUNGS, currentLesson, escalationReport, lessonNames, loadLessons, parseFrontmatter, readFireLog, readQueue, rungOf,
  type ActivationRecord, type ActivationStatus, type Queue,
} from "@dodd/lessons";
import { WORKSPACE_ROOT } from "@/lib/config";
import { contentRef, lessonSourceRefs, type SourceRef } from "@/lib/data/source-paths";
import { deliveryOf } from "@/lib/lesson-delivery";
import type { PageError } from "@/lib/pages/page-view";

/** `waiting`: no session gets it before you approve it. `inactive`: superseded or retired. `unknown`: what decides it can't be read. */
export type LessonState = "waiting" | "recurring" | "working" | "unused" | "inactive" | "unknown";
export interface ListedLesson {
  id: string;
  title: string;
  summary: string;
  category: string;
  state: LessonState;
  /** "superseded" or "retired", for one that is not in use. */
  status: string;
  /** How strongly it is delivered, 1 to 5 (RUNGS in @dodd/lessons), and in words how sessions get it. */
  rung: number;
  delivery: string;
  /** How often sessions got it in 14 days, and when last. `null`: not known. */
  deliveries: number | null;
  last: string | null;
  /** How often its problem came back since it was last strengthened, each with the session log that says so. `null`: not known. */
  recurrences: number | null;
  cases: { what: string; date: string | null; href: string }[];
  /** What would make it stronger, and the rung that one press can apply. */
  proposal?: { text: string; apply?: number };
  verified?: string;
  /** A change of it, or that it is gone, waits for your approval. */
  waits?: "change" | "removal";
  /** The first thing that is wrong with its file. */
  problem?: string;
  file: SourceRef;
  sources: SourceRef[];
}
export interface LessonList {
  lessons: ListedLesson[];
  /** What waits for you: candidates to decide, and changes to approve. `null`: not known. */
  waiting: { candidates: number | null; approvals: number };
  activation: ActivationStatus["status"];
  unreadable: PageError[];
}

/** Written with "/" on every system. */
const LESSONS = FOLDER.replaceAll("\\", "/");
const DAYS = 14 * 86_400_000;
/** A session log is content/<path>, and opens in the Library. */
const logHref = (file: string) => `/library?item=${encodeURIComponent(file)}`;
/** Without a path of this PC, which is in every message of the file system and of the queue. */
function why(err: unknown): string {
  const code = (err as NodeJS.ErrnoException).code;
  return code && /^E[A-Z]+$/.test(code) ? `the system says ${code}` : "it is damaged";
}
/** Its file or folder is there and can't be read. A missing one is an empty one. */
function readable(file: string, read: (file: string) => void): unknown {
  try {
    read(file);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") return err;
  }
  return undefined;
}

export function readLessonList(ws = WORKSPACE_ROOT, now = Date.now()): LessonList {
  // @dodd/lessons takes a folder and a log that can't be read for empty ones.
  const folder = readable(path.join(ws, FOLDER), (f) => fs.readdirSync(f));
  if (folder) throw new Error(`The folder ${LESSONS} can't be read: ${why(folder)}. Check it, then retry.`);
  const { lessons, problems, pending, activation } = loadLessons(ws, { useCache: false });
  const unreadable: PageError[] = [];

  const got = new Map<string, { deliveries: number; last: string }>();
  const log = readable(path.join(ws, ".dodd", "lessons", "fired.jsonl"), (f) => {
    // A folder in its place opens without an error on Windows.
    if (!fs.statSync(f).isFile()) throw Object.assign(new Error("not a file"), { code: "EISDIR" });
    fs.closeSync(fs.openSync(f, "r"));
  });
  if (log) unreadable.push({ name: "Deliveries", reason: `How often sessions got each lesson is not known. Check the file .dodd/lessons/fired.jsonl, then retry: ${why(log)}.` });
  else for (const { lesson, at } of readFireLog(ws)) {
    const was = got.get(lesson) ?? { deliveries: 0, last: "" };
    got.set(lesson, { deliveries: was.deliveries + (Date.parse(at) >= now - DAYS ? 1 : 0), last: at > was.last ? at : was.last });
  }

  let queue: Queue | null = null;
  try {
    queue = readQueue(ws);
  } catch (err) {
    unreadable.push({ name: "Candidates and recurrences", reason: `Which candidates wait and which lessons came back is not known. Check the file .dodd/lessons/queue.json, then retry: ${why(err)}.` });
  }
  // While lessons are paused every one waits; otherwise the new ones do.
  const names = activation.status === "ok" ? pending.filter((p) => p.kind !== "change" && p.kind !== "removal").map((p) => p.id) : lessonNames(ws).filter((id) => ID_RE.test(id));
  const held = names.map((id) => currentLesson(ws, id));
  const known = [...lessons, ...held.flatMap(({ id, record }) => (record ? [{ ...record, id }] : []))];
  const back = new Map((queue ? escalationReport(ws, { lessons: known as typeof lessons, queue }) : []).map((e) => [e.lesson, e]));

  const wrong = new Map(problems.map((p) => [p.id, p.errors[0] ?? p.warnings[0]]));
  const rowOf = (id: string, record: ActivationRecord, sources: unknown, over: Partial<ListedLesson> = {}): ListedLesson => {
    const { deliveries = 0, last = null } = got.get(id) ?? {};
    const e = back.get(id);
    const rung = rungOf(record as never);
    const cases = queue?.recurrences[id] ?? [];
    const state = record.status !== "active" ? "inactive" : e ? "recurring" : log || !queue ? "unknown" : last ? "working" : "unused";
    return {
      id, title: record.title, summary: record.summary, category: record.category, status: record.status, state, rung, delivery: deliveryOf(record).text,
      deliveries: log ? null : deliveries, last, recurrences: queue ? e?.recurrences ?? (record.status === "active" ? 0 : cases.length) : null,
      cases: cases.map((r) => ({ what: r.what, date: r.date, href: logHref(r.path) })),
      proposal: e?.proposal ? { text: `${RUNGS[e.proposal.next]}: ${e.proposal.reason}`, apply: e.proposal.auto ? e.proposal.next : undefined } : undefined,
      problem: wrong.get(id), file: contentRef(`vault/lessons/${id}/README.md`), sources: lessonSourceRefs(sources), ...over,
    };
  };

  const rows = lessons.map((l) => rowOf(l.id, l, l.sources, { verified: l.last_verified, waits: l.pending }));
  for (const { id, record, text } of held) {
    if (record) rows.push(rowOf(id, record, parseFrontmatter(text ?? "")?.sources, { state: "waiting", proposal: undefined }));
  }

  const listed = new Set(rows.map((r) => r.id));
  for (const { id, errors } of problems) {
    if (errors.length && ID_RE.test(id) && !listed.has(id)) unreadable.push({ name: id, reason: `${LESSONS}/${id}/README.md is not a valid lesson, so no session gets it: ${errors.join("; ")}. Correct the file, then retry.`, item: true });
  }
  return {
    lessons: rows, activation: activation.status, unreadable,
    waiting: { candidates: queue ? queue.items.filter((i) => i.status === "pending").length : null, approvals: pending.length },
  };
}
