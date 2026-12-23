// The lessons as the Lessons page lists them: each one once, also the ones that no session gets because they wait for your approval, with
// how often sessions got it, how often its problem came back and what is wrong with its file. Each source is read once and nothing is
// written, the lesson index included. The approvals have their own reader (lessons.ts).
// Pinned by scripts/lessons-read.selftest.ts.
import "server-only";
import fs from "node:fs";
import path from "node:path";
import {
  ACTIVATION_PROBLEM_ID, LESSONS_DIR as FOLDER, currentLesson, escalationReport, loadLessons, parseFrontmatter, readQueue, rungOf, splitFrontmatter,
  type ActivationRecord, type ActivationStatus, type Queue,
} from "@dodd/lessons";
import { WORKSPACE_ROOT } from "@/lib/config";
import { contentRef, lessonSourceRefs, type SourceRef } from "@/lib/data/source-paths";
import { deliveryOf, setOffBy, whyStronger, type SetOff } from "@/lib/lesson-delivery";
import type { PageError } from "@/lib/pages/page-view";
import { counted } from "@/lib/pages/words";

/** `waiting`: no session gets it before you approve it. `inactive`: superseded or retired. `unknown`: what decides it can't be read. */
export type LessonState = "waiting" | "recurring" | "working" | "unused" | "inactive" | "unknown";
/** A row of the list. */
export interface ListedLesson {
  id: string;
  title: string;
  summary: string;
  category: string;
  state: LessonState;
  /** "superseded" or "retired", for one that is not in use. */
  status: string;
  /** How strongly it is delivered, 1 to 5 (`rungOf` in @dodd/lessons). */
  rung: number;
  /** How often sessions got it in 14 days, and when last. `null`: not known. */
  deliveries: number | null;
  last: string | null;
  /** How often its problem came back since it was last strengthened. `null`: not known. */
  recurrences: number | null;
  /** A change of it, or that it is gone, waits for your approval. */
  waits?: "change" | "removal";
  /** What is wrong with its file or its approval ("Its file has a problem: title is required"), or could be better in its file. */
  problem?: string;
}
/** What the open lesson says beyond its row. */
export interface Lesson extends ListedLesson {
  /** How sessions get it, in words. */
  delivery: string;
  setOff: SetOff;
  /** Every time its problem came back, the newest first, each with the session log that says so. */
  cases: { what: string; date: string | null; href: string }[];
  /** The rung that would make it stronger, why, and whether one press can apply it. */
  proposal?: { next: number; why: string; auto: boolean };
  verified?: string;
  /** Its file is there, can be read and is valid. Only then can a press change it, because each one writes into the file. */
  writable: boolean;
  /** Its own file first. */
  sources: LessonSource[];
}
/** `copy`: the path from the workspace's folder, for what is a file in it. */
export type LessonSource = Pick<SourceRef, "label" | "href" | "meta"> & { copy?: string };
export interface LessonList {
  lessons: Lesson[];
  /** The ids of what waits for you in Review: candidates to decide, and changes to approve. `null`: not known. */
  waiting: { candidates: string[] | null; approvals: string[] };
  /** What the last intake could not read, each file once: the rest of it became candidates. */
  intake: { name: string; reason: string }[];
  activation: ActivationStatus["status"];
  unreadable: PageError[];
}

/** Written with "/" on every system. */
const LESSONS = FOLDER.replaceAll("\\", "/");
const DAYS = 14 * 86_400_000;
/** How @dodd/lessons starts a problem with the approval of one lesson, not with its file. */
const APPROVAL = "approval record:";
/** What @dodd/lessons says about a file, for a reader who doesn't know the word. */
const plain = (fault: string) => (fault.startsWith("no frontmatter") ? "the fields at its top are missing or damaged" : fault);
const sourceOf = ({ label, abs, href, meta }: SourceRef): LessonSource => {
  const at = abs && path.relative(WORKSPACE_ROOT, abs).replaceAll("\\", "/");
  return { label, href, meta, copy: at && !at.startsWith("..") && !path.isAbsolute(at) ? at : undefined };
};
/** A session log is content/<path>, and opens in the Library. */
const logHref = (file: string) => `/library?item=${encodeURIComponent(file)}`;
/** Without a path of this PC, which is in every message of the file system and of the queue. */
function why(err: unknown): string {
  const code = (err as NodeJS.ErrnoException).code;
  return code && /^E[A-Z]+$/.test(code) ? `the system says ${code}` : "it is damaged";
}
/** Reads a file or a folder. A missing one is an empty one; every other failure is `err`. */
function attempt<T>(none: T, read: () => T): { got: T; err?: unknown } {
  try {
    return { got: read() };
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "ENOENT" ? { got: none } : { got: none, err };
  }
}
/** Whether a file that is there can be opened. On Windows a folder in its place opens without an error. */
function openable(file: string) {
  const fd = fs.openSync(file, "r");
  try {
    if (!fs.fstatSync(fd).isFile()) throw Object.assign(new Error("not a file"), { code: "EISDIR" });
  } finally {
    fs.closeSync(fd);
  }
}

type Got = Map<string, { deliveries: number; last: string }>;
/** How often sessions got each lesson. `bad`: the lines that say nothing, which @dodd/lessons leaves out without a word. */
function readDeliveries(file: string, since: number): { got: Got; bad: number } {
  const got: Got = new Map();
  let bad = 0;
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    let entry: { lesson?: unknown; at?: unknown } | null = null;
    try {
      entry = JSON.parse(line);
    } catch { /* counted below */ }
    if (typeof entry?.lesson !== "string" || typeof entry.at !== "string" || Number.isNaN(Date.parse(entry.at))) {
      bad++;
      continue;
    }
    const was = got.get(entry.lesson) ?? { deliveries: 0, last: "" };
    got.set(entry.lesson, { deliveries: was.deliveries + (Date.parse(entry.at) >= since ? 1 : 0), last: entry.at > was.last ? entry.at : was.last });
  }
  return { got, bad };
}

/** What stands under the fields of a lesson's file. `null`: nothing, or it can't be read. */
export function lessonText(id: string, ws = WORKSPACE_ROOT): string | null {
  try {
    const { text } = currentLesson(ws, id);
    return (text && (splitFrontmatter(text)?.body ?? text).trim()) || null;
  } catch {
    return null; // readLessonList says why
  }
}

export function readLessonList(ws = WORKSPACE_ROOT, now = Date.now()): LessonList {
  // @dodd/lessons takes a folder that can't be read for an empty one, and a lesson whose file can't be read for a removed or a changed one.
  const folder = attempt([], () => fs.readdirSync(path.join(ws, FOLDER), { withFileTypes: true }).filter((e) => e.isDirectory() && !/^[_.]/.test(e.name)).map((e) => e.name));
  if (folder.err) throw new Error(`The folder ${LESSONS} can't be read: ${why(folder.err)}. Check it, then retry.`);
  const closed = new Map(folder.got.flatMap((id) => {
    const { err } = attempt(undefined, () => openable(path.join(ws, FOLDER, id, "README.md")));
    return err ? [[id, why(err)] as const] : [];
  }));
  const { lessons, problems, pending: asked, activation } = loadLessons(ws, { useCache: false });
  const pending = asked.filter((p) => !closed.has(p.id));
  const unreadable: PageError[] = [];

  const { got: { got, bad }, err: log } = attempt({ got: new Map() as Got, bad: 0 }, () => readDeliveries(path.join(ws, ".dodd", "lessons", "fired.jsonl"), now - DAYS));
  if (log) unreadable.push({ name: "Deliveries", reason: `How often sessions got each lesson is not known. Check the file .dodd/lessons/fired.jsonl, then retry: ${why(log)}.` });
  else if (bad) unreadable.push({ name: "Deliveries", reason: `${counted(bad, "line")} of the file .dodd/lessons/fired.jsonl ${bad === 1 ? "is" : "are"} damaged, so sessions may have got a lesson more often than it says. Correct the file, then retry.` });

  let queue: Queue | null = null;
  try {
    const read = readQueue(ws);
    if (!Object.values(read.recurrences).flat().every((r) => typeof r?.path === "string" && typeof (r.date ?? "") === "string")) throw new Error("a recurrence without its session log or with a damaged date");
    queue = read;
  } catch (err) {
    unreadable.push({ name: "Candidates and recurrences", reason: `Which candidates wait and which lessons came back is not known. Check the file .dodd/lessons/queue.json, then retry: ${why(err)}.` });
  }
  // While lessons are paused every one waits; otherwise the new ones do.
  const names = activation.status === "ok" ? pending.filter((p) => p.kind !== "change" && p.kind !== "removal").map((p) => p.id) : folder.got.filter((id) => !closed.has(id));
  const held = names.map((id) => currentLesson(ws, id));
  const known = [...lessons, ...held.flatMap(({ id, record }) => (record ? [{ ...record, id }] : []))];
  const back = new Map((queue ? escalationReport(ws, { lessons: known as typeof lessons, queue }) : []).map((e) => [e.lesson, e]));

  const wrong = new Map(problems.map(({ id, errors: [error], warnings }) => [id, error?.startsWith(APPROVAL) ? "Its approval on this machine is damaged" : error ? `Its file has a problem: ${plain(error)}` : `Its file could be better: ${warnings[0]}`]));
  for (const [id, reason] of closed) wrong.set(id, `Its file can't be read: ${reason}`);
  // @dodd/lessons names a lesson twice when its file and its approval are both wrong. Here it is one lesson with two faults.
  const faults = new Map<string, { file: string[]; approval: boolean }>();
  for (const { id, errors } of problems) {
    if (!errors.length) continue;
    const was = faults.get(id) ?? { file: [], approval: false };
    const file = errors.filter((e) => !e.startsWith(APPROVAL)).map(plain);
    faults.set(id, { file: [...was.file, ...file], approval: was.approval || file.length < errors.length });
  }
  // One whose folder is gone, too, is in no list of @dodd/lessons, but its approval waits as the others do.
  const lost = [...faults].filter(([id, f]) => f.approval && id !== ACTIVATION_PROBLEM_ID && !asked.some((p) => p.id === id)).map(([id]) => id);
  const gone = new Set(pending.filter((p) => p.kind === "removal").map((p) => p.id));
  const rowOf = (id: string, record: ActivationRecord, sources: unknown, over: Partial<Lesson> = {}): Lesson => {
    const { deliveries = 0, last = null } = got.get(id) ?? {};
    const e = back.get(id);
    const rung = rungOf(record as never);
    const cases = [...(queue?.recurrences[id] ?? [])].sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "") || String(b.recordedAt ?? "").localeCompare(String(a.recordedAt ?? "")));
    const state = record.status !== "active" ? "inactive" : e ? "recurring" : log || !queue ? "unknown" : last ? "working" : bad ? "unknown" : "unused";
    return {
      id, title: record.title, summary: record.summary, category: record.category, status: record.status, state, rung, delivery: deliveryOf(record).text, setOff: setOffBy(record),
      deliveries: log || (bad && !deliveries) ? null : deliveries, last, recurrences: queue ? e?.recurrences ?? (record.status === "active" ? 0 : cases.length) : null,
      cases: cases.map((r) => ({ what: r.what, date: r.date, href: logHref(r.path) })),
      proposal: e?.proposal ? { next: e.proposal.next, why: whyStronger(e), auto: e.proposal.auto } : undefined,
      writable: !closed.has(id) && !gone.has(id) && !faults.get(id)?.file.length,
      problem: wrong.get(id), sources: [...(gone.has(id) ? [] : [contentRef(`vault/lessons/${id}/README.md`)]), ...lessonSourceRefs(sources)].map(sourceOf), ...over,
    };
  };

  const rows = lessons.map((l) => rowOf(l.id, l, l.sources, { verified: l.last_verified, waits: closed.has(l.id) ? undefined : l.pending }));
  for (const { id, record, text } of held) {
    if (!record) continue;
    const { sources, last_verified: date } = parseFrontmatter(text ?? "") ?? {};
    // YAML makes a date without quotes one of its own.
    const verified = date instanceof Date ? date.toISOString().slice(0, 10) : typeof date === "string" ? date : undefined;
    rows.push(rowOf(id, record, sources, { state: "waiting", proposal: undefined, verified }));
  }

  const listed = new Set(rows.map((r) => r.id));
  for (const [id, reason] of closed) unreadable.push({ name: id, reason: `${LESSONS}/${id}/README.md can't be read: ${reason}. ${listed.has(id) ? "Sessions get the approved version." : "No session gets it."} Check the file, then retry.`, item: true });
  for (const [id, { file, approval }] of faults) {
    if (id === ACTIVATION_PROBLEM_ID || id.startsWith(".") || listed.has(id) || closed.has(id)) continue;
    const also = approval ? " Its approval in .dodd/lessons/activations.json is damaged, too." : "";
    unreadable.push({
      name: id, item: true,
      reason: file.length ? `${LESSONS}/${id}/README.md is not a valid lesson, so no session gets it: ${file.join("; ")}.${also} Correct the file, ${approval ? "approve it again in Review, " : ""}then retry.`
        : `Its approval in .dodd/lessons/activations.json is damaged, so no session gets it. Approve it again in Review, then retry.`,
    });
  }
  const faulty = [queue?.intake?.errors ?? []].flat().filter((e) => typeof e?.path === "string");
  return {
    lessons: rows, activation: activation.status, unreadable,
    waiting: { candidates: queue ? queue.items.filter((i) => i.status === "pending").map((i) => i.cid) : null, approvals: [...pending.map((p) => p.id), ...lost] },
    intake: [...new Set(faulty.map((e) => e.path))].map((name) => ({ name, reason: faulty.filter((e) => e.path === name).map((e) => (typeof e.error === "string" && e.error) || "it could not be read").join("; ") })),
  };
}
