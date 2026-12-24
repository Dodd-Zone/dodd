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

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { writeFileAtomic } from "@dodd/core-lib/fs-atomic";
import { recordActivity } from "./activity.ts";
import { cutAtWord, plainWords } from "./excerpt.ts";
import type { TaskStore } from "./store.ts";
import { TaskNotFoundError } from "./store.ts";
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
 *  its delivered answers placed among them by time. A torn line is skipped. */
export function listComments(contentDir: string, taskId: string): TaskComment[] {
  const file = fileOf(contentDir, taskId);
  const answers = answerRecords(contentDir, taskId);
  if (!answers.length) return listLines(file);
  const merged: TaskComment[] = [];
  let i = 0;
  for (const c of listLines(file)) {
    while (i < answers.length && answers[i].at < c.at) merged.push(answers[i++]);
    merged.push(c);
  }
  return merged.concat(answers.slice(i));
}

function listLines(file: string): TaskComment[] {
  if (!existsSync(file)) return [];
  const out: TaskComment[] = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      const c = JSON.parse(line) as TaskComment;
      if (c && typeof c.text === "string" && c.author) out.push(c);
    } catch {
      /* a half-written line from a hand edit: skip it */
    }
  }
  return out;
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
    const before = existsSync(file) ? readFileSync(file, "utf8").trimEnd() : "";
    writeFileAtomic(file, `${before ? `${before}\n` : ""}${JSON.stringify(comment)}\n`);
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
