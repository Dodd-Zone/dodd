// Comments on a task: a conversation between you and the agents working on
// it, kept apart from the task's notes (which are one editable text). One
// JSON line per comment in content/tasks/comments/<id>.jsonl, rewritten
// atomically on every add, so a comment is on disk before the call returns.
// A numbered answer to a question the task asked arrives as its own immutable
// record beside them (<id>.answers/, task-delivery.ts); listComments shows both.
//
// The author is always passed in by the caller, never read from the
// environment here: the dashboard says "me" for the browser and the caller's
// name for an API client; the MCP server says which agent it is.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { writeFileAtomic } from "@dodd/core-lib/fs-atomic";
import { recordActivity } from "./activity.ts";
import { cutAtWord, plainWords } from "./excerpt.ts";
import type { TaskStore } from "./store.ts";
import { isMissing, TaskNotFoundError } from "./store.ts";
import { answerRecords } from "./task-delivery.ts";
import { withStoreWrite } from "./write-lock.ts";

export interface CommentAuthor {
  /** "me": typed in the dashboard. "agent": an MCP or API caller. */
  kind: "me" | "agent";
  /** "me", or the agent's name ("claude", "codex", "api"). */
  name: string;
}

export interface TaskComment {
  id: string;
  at: string;
  author: CommentAuthor;
  text: string;
  /** The Claude session the agent wrote it from, when it said. */
  session?: string;
  /** On a delivered answer only: the question and the answer revision it carries. */
  decision?: { id: string; rev: number; claim_digest: string; choice: string; note?: string };
}

export interface CommentInput {
  text: string;
  author: CommentAuthor;
  session?: string;
}

const MAX = 20_000;
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NAME = /^[\w .@-]{1,40}$/;

export class CommentInvalidError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CommentInvalidError";
  }
}

function fileOf(contentDir: string, taskId: string): string {
  if (!/^T-\d{4,}$/.test(taskId)) throw new TaskNotFoundError(taskId);
  return join(contentDir, "tasks", "comments", `${taskId}.jsonl`);
}

/** A task's comments, oldest first: the <id>.jsonl lines in file order, with
 *  its delivered answers placed among them by time. A torn line is skipped.
 *  Those that a restore left in the trash come first (leftInTrash).
 *  `onUnread` gets a file and how many of its lines are torn, or why the one in
 *  the trash can't be read: the others are then returned all the same. Without it
 *  that is thrown, as it always is for the task's own file. */
export function listComments(contentDir: string, taskId: string, onUnread?: (file: string, what: number | Error) => void): TaskComment[] {
  const file = fileOf(contentDir, taskId);
  const answers = answerRecords(contentDir, taskId);
  // The trash first: a restore that is under way takes them from there to here.
  const trash = join(contentDir, ".trash", "tasks"), leftover = join(trash, "comments", `${taskId}.jsonl`);
  let left: string[] = [];
  try {
    left = leftInTrash(trash, leftover, taskId);
  } catch (e) {
    if (!onUnread) throw e;
    onUnread((e as NodeJS.ErrnoException).path ?? leftover, e as Error);
  }
  const here = linesOf(file);
  const comments = [...new Set([...left, ...here])].flatMap(commentIn);
  for (const [at, lines] of [[leftover, left], [file, here]] as const) {
    const torn = lines.filter((line) => !commentIn(line).length).length;
    if (torn) onUnread?.(at, torn);
  }
  if (!answers.length) return comments;
  const merged: TaskComment[] = [];
  let i = 0;
  for (const c of comments) {
    while (i < answers.length && answers[i].at < c.at) merged.push(answers[i++]);
    merged.push(c);
  }
  return merged.concat(answers.slice(i));
}

/** None when the file isn't there. Any other failure is thrown, with the file in `path`: what is refused is not missing. */
function linesOf(file: string): string[] {
  try {
    return readFileSync(file, "utf8").split("\n").filter((line) => line.trim());
  } catch (e) {
    if (isMissing(e)) return [];
    throw Object.assign(e as Error, { path: file });
  }
}

/** The comments of a task that was restored without them, which versions up to 0.65.0 could do when the system refused
 *  the second file. They are read where they lie; the next move of the task joins the two files (moveTask in store.ts).
 *  With a task of that id in the trash they belong to that one. */
function leftInTrash(trash: string, file: string, taskId: string): string[] {
  let lines: string[] = [], refused: unknown;
  try {
    lines = linesOf(file);
  } catch (e) {
    refused = e;
  }
  if (!refused && !lines.length) return [];
  if (readdirSync(trash).some((name) => name === `${taskId}.md` || (name.startsWith(`${taskId}-`) && name.endsWith(".md")))) return [];
  if (refused) throw refused;
  return lines;
}

/** The comment in a line; none in a half-written one, as from a hand edit. */
function commentIn(line: string): TaskComment[] {
  try {
    const c = JSON.parse(line) as TaskComment | null;
    return c && typeof c.text === "string" && c.author ? [c] : [];
  } catch {
    return [];
  }
}

/** Takes the task write lock: an add rewrites the file, so two at once would keep only one, and one during a
 *  delete would leave a comment behind. Throws StoreBusyError when the lock stays taken; nothing is written then.
 *  Never call it while holding that lock: it waits for itself and fails. */
export function addComment(store: TaskStore, contentDir: string, stateDir: string, taskId: string, input: CommentInput): TaskComment {
  const text = String(input.text ?? "").replace(/\r\n/g, "\n").trim();
  if (!text) throw new CommentInvalidError("a comment needs some text");
  if (text.length > MAX) throw new CommentInvalidError(`a comment is longer than ${MAX} characters`);
  const kind = input.author?.kind === "me" ? "me" : "agent";
  const name = kind === "me" ? "me" : String(input.author?.name ?? "").trim() || "agent";
  if (!NAME.test(name)) throw new CommentInvalidError(`"${name}" is not an author name`);
  const session = input.session?.trim();
  if (session && !SESSION_ID.test(session)) throw new CommentInvalidError(`not a session id: ${session}`);

  const { task, comment } = withStoreWrite(stateDir, "task", () => {
    const task = store.get(taskId);
    if (!task) throw new TaskNotFoundError(taskId);
    const comment: TaskComment = {
      id: `C-${randomBytes(4).toString("hex")}`,
      at: new Date().toISOString(),
      author: { kind, name },
      text,
      ...(session ? { session } : {}),
    };
    const file = fileOf(contentDir, taskId);
    // The older lines stay byte for byte: read as text, a file that isn't UTF-8 would lose letters.
    const before = existsSync(file) ? readFileSync(file) : Buffer.alloc(0);
    let end = before.length;
    // Only the blanks at the very end go: space, tab and the line ends.
    while (end && (before[end - 1] === 32 || (before[end - 1]! >= 9 && before[end - 1]! <= 13))) end--;
    writeFileAtomic(file, Buffer.concat([before.subarray(0, end), Buffer.from(`${end ? "\n" : ""}${JSON.stringify(comment)}\n`)]));
    return { task, comment };
  });
  recordActivity(stateDir, {
    kind: "task.comment",
    ref: taskId,
    title: `${task.key ?? taskId} ${task.title}`,
    detail: `${name}: ${cutAtWord(plainWords(text), 139)}`,
    plain: true,
    href: `/tasks?task=${taskId}`,
    actor: kind === "me" ? "dashboard" : name,
  });
  return comment;
}
