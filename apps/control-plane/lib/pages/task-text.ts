// The notes of a task as they are shown and edited, its checklist, and its smaller fields as one form of texts. Pure, for the server and
// the browser. Pinned by scripts/task-record.selftest.ts.

import type { Task, TaskPatch } from "@/lib/tasks-client";

/** The notes without the line breaks that the file has around them. */
export const notesOf = (body: string): string => body.replace(/\r\n/g, "\n").replace(/^\n+|\n+$/g, "");

export interface ChecklistItem { text: string; done: boolean }
interface Item extends ChecklistItem { line: number }

const FENCE = /^\s*(```|~~~)/;
const HEADING = /^#{1,6}\s/;

function itemsIn(lines: readonly string[]): Item[] {
  const items: Item[] = [];
  let fenced = false;
  lines.forEach((text, line) => {
    if (FENCE.test(text)) fenced = !fenced;
    const item = fenced ? null : /^\s*[-*]\s+\[([ xX])\]\s+(.*)$/.exec(text);
    if (item) items.push({ line, done: item[1] !== " ", text: item[2]! });
  });
  return items;
}

/** The items that can be ticked, in the order of the notes. A line in a code block is none. */
export const checklistOf = (notes: string): ChecklistItem[] => itemsIn(notes.split("\n")).map(({ text, done }) => ({ text, done }));

const MARKED = /`|\*\*|\]\(|\[\[|https?:\/\//;
/** The words of an item without its Markdown, for the name of its box. */
export const plainOf = (text: string): string => text.replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/`([^`]*)`/g, "$1").replace(/\*\*(.+?)\*\*/g, "$1") || text;

/** The notes with the item at `index` ticked, or not. Null where another item, or none, stands there by now. */
export function tick(notes: string, index: number, { text, done }: ChecklistItem): string | null {
  const lines = notes.split("\n");
  const item = itemsIn(lines)[index];
  if (!item || item.text !== text || item.done !== done) return null;
  lines[item.line] = lines[item.line]!.replace(/\[[ xX]\]/, done ? "[ ]" : "[x]");
  return lines.join("\n");
}

/**
 * The notes without their checklist, which has a section of its own. They keep it where the list alone would say less: items under more
 * than one heading, with text of their own between or below them, or with a link or code in them.
 */
export function withoutChecklist(notes: string): string {
  const lines = notes.split("\n");
  const items = itemsIn(lines), at = items.map((item) => item.line);
  if (!at.length || items.some((item) => MARKED.test(item.text))) return notes;
  const first = at[0]!, last = at.at(-1)!;
  const whole = lines.slice(first, last + 1).every((text, i) => !text.trim() || at.includes(first + i)) && !/^\s+\S/.test(lines[last + 1] ?? "");
  if (!whole) return notes;
  const before = notesOf(lines.slice(0, first).join("\n")).split("\n"), after = notesOf(lines.slice(last + 1).join("\n"));
  // A heading with nothing left under it goes with its list.
  if (HEADING.test(before.at(-1)!) && (!after || HEADING.test(after))) before.pop();
  return notesOf(`${before.join("\n").trimEnd()}\n\n${after}`);
}

/** The smaller fields that the form shows as text, each with what it is called inside a sentence. A list has one entry in a line, the
 *  labels stand between commas. */
export const DETAILS = {
  labels: "label list", scheduled: "day to do it on", estimate: "estimate", waiting_on: "reason for waiting", jira: "Jira key",
  repo: "repository", branch: "branch", worktree: "worktree", pr: "pull request", links: "list of links", refs: "list of files and folders",
} as const;
export type Detail = keyof typeof DETAILS;
export type TaskForm = Record<Detail | "notes", string>;

const several = (name: string): string | null => (name === "labels" ? ", " : name === "links" || name === "refs" ? "\n" : null);

export function formOf(task: Pick<Task, "body" | Detail>): TaskForm {
  const details = (Object.keys(DETAILS) as Detail[]).map((name) => {
    const value = task[name];
    return [name, Array.isArray(value) ? value.join(several(name)!) : value ?? ""];
  });
  return { notes: notesOf(task.body), ...Object.fromEntries(details) } as TaskForm;
}

/** What the store gets for the fields of the form that were changed. An empty one is taken off the task. */
export function patchOf(changed: Partial<TaskForm>): TaskPatch {
  const patch = Object.entries(changed).map(([name, text]) => {
    if (name === "notes") return ["body", text];
    const entries = several(name) ? text.split(name === "labels" ? "," : "\n").map((one) => one.trim()).filter(Boolean) : null;
    return [name, entries ? (entries.length ? [...new Set(entries)] : null) : text.trim() || null];
  });
  return Object.fromEntries(patch) as TaskPatch;
}
