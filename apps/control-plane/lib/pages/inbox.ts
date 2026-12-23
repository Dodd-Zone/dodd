// The loaders of the Inbox: the notes that wait and the ones that have left it, with the tasks they became, and one of them for its panel.
// Pinned by scripts/inbox-read.selftest.ts.

import fs from "node:fs";
import path from "node:path";
import type { CleanHtml } from "@dodd/ui/document/html";
import { readInbox, trashedTitle, type StoredNote } from "@/lib/data/inbox";
import { codeOf } from "@/lib/data/read-error";
import { projectChoices, taskStore } from "@/lib/data/tasks";
import { safeResolveItem } from "@/lib/fs-utils";
import { renderMarkdown } from "@/lib/markdown";
import type { ProjectChoice, Task } from "@/lib/tasks-client";
import { pageLoader, type PageError } from "./page-view";
import { recordLoader } from "./record-view";

/** `gone`: the task has been deleted since. Without a title and not gone, the tasks could not be read. */
export interface MadeTask {
  id: string;
  key?: string;
  title?: string;
  gone?: boolean;
}
export interface ListedNote extends Omit<StoredNote, "became" | "body"> {
  became: MadeTask[];
}
export interface InboxPage {
  rows: ListedNote[];
}
export interface NoteRecord extends ListedNote {
  /** What stands under the title, as it is edited and as it is read. Empty where the title is the whole note. */
  body: string;
  html: CleanHtml;
  /** What it was filed as is not at that place any more. */
  filedGone?: boolean;
  /** The projects a task can be filed under. */
  projects: ProjectChoice[];
}

/** The text of a note that has left the Inbox, as far as the search of the list looks: every reading of the page sends it. */
const SEARCHED = 1000;

const tasksUnread = (err: unknown): PageError => ({ name: "Tasks", reason: `Which tasks the processed notes became is shown by number only. Check the folder content/tasks, then retry. The system says: ${(err as NodeJS.ErrnoException).code ?? "unknown error"}` });
const madeOf = (tasks: Task[] | null) => {
  const known = tasks && new Map(tasks.map((t) => [t.id, t]));
  return (id: string): MadeTask => (known ? { id, key: known.get(id)?.key, title: known.get(id)?.title, gone: !known.has(id) } : { id });
};
function readTasks(partial: PageError[]): Task[] | null {
  try {
    return taskStore().list();
  } catch (err) {
    partial.push(tasksUnread(err));
    return null;
  }
}

export const loadInboxPage = pageLoader("Notes", { rows: [] } as InboxPage, () => {
  const { notes, unreadable: partial } = readInbox();
  const made = madeOf(notes.some((n) => n.became.length) ? readTasks(partial) : null);
  return { rows: notes.map(({ body: _, ...n }) => ({ ...n, ...(n.status === "waiting" ? {} : { text: n.text.slice(0, SEARCHED) }), became: n.became.map(made) })), partial };
});

/** A note is written as it comes: a line that ends there ends here, too. Markdown would join it with the next one. */
const keepLines = (text: string) => text.replace(/([^\n])\n(?=[^\n])/g, "$1  \n");

/** Only what is not there is gone; what can't be read is there. */
function isGone(id: string): boolean {
  const file = safeResolveItem(id);
  if (!file) return true;
  try {
    fs.statSync(file);
    return false;
  } catch (err) {
    return ["ENOENT", "ENOTDIR"].includes(codeOf(err) ?? "");
  }
}

/** One note, by its address in the list or by its file. */
export const loadNote = recordLoader<NoteRecord>("Note", async (id) => {
  const { notes, unreadable } = readInbox();
  const note = notes.find((n) => n.id === id) ?? notes.find((n) => n.file === id);
  if (!note) {
    // It is not gone where its own file, or a folder of notes, can't be read.
    const held = unreadable.find((u) => !u.item || u.name === path.basename(id));
    if (held) throw new Error(held.reason);
    const title = trashedTitle(id);
    return title === undefined ? null : { trashed: title };
  }
  const partial: PageError[] = [];
  const tasks = note.status === "waiting" || note.became.length ? readTasks(partial) : [];
  return {
    ...note,
    became: note.became.map(madeOf(tasks)),
    ...(note.filed && isGone(note.filed.id) ? { filedGone: true } : {}),
    html: renderMarkdown(keepLines(note.body), { itemHref: (item) => `/library?item=${encodeURIComponent(item)}` }),
    projects: note.status === "waiting" ? projectChoices(tasks ?? []) : [],
    partial,
  };
});
