// The loader of the Inbox: the notes that wait and the ones that have left it, with the tasks they became.
// Pinned by scripts/inbox-read.selftest.ts.

import { readInbox, type StoredNote } from "@/lib/data/inbox";
import { taskStore } from "@/lib/data/tasks";
import { pageLoader } from "./page-view";

/** `gone`: the task has been deleted since. Without a title and not gone, the tasks could not be read. */
export interface MadeTask {
  id: string;
  key?: string;
  title?: string;
  gone?: boolean;
}
export interface ListedNote extends Omit<StoredNote, "became"> {
  became: MadeTask[];
}
export interface InboxPage {
  rows: ListedNote[];
}

export const loadInboxPage = pageLoader("Notes", { rows: [] } as InboxPage, () => {
  const { notes, unreadable: partial } = readInbox();
  let made = (id: string): MadeTask => ({ id });
  if (notes.some((n) => n.became.length)) {
    try {
      const tasks = new Map(taskStore().list().map((t) => [t.id, t]));
      made = (id) => ({ id, key: tasks.get(id)?.key, title: tasks.get(id)?.title, gone: !tasks.has(id) });
    } catch (err) {
      partial.push({ name: "Tasks", reason: `Which tasks the processed notes became is shown by number only. Check the folder content/tasks, then retry. The system says: ${(err as NodeJS.ErrnoException).code ?? "unknown error"}` });
    }
  }
  return { rows: notes.map((n) => ({ ...n, became: n.became.map(made) })), partial };
});
