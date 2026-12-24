"use client";

// What can be done with a note: make something of it, archive it, delete it, and take the last two back. Each answer that comes after
// somebody has gone on to another note leaves that one open and says so in a toast.

import { useRouter } from "next/navigation";
import { useContext, useEffect, useRef, useState } from "react";
import { RecordContext, useChange } from "@/components/page/record-context";
import { toast } from "@/components/shell/ToastHost";
import { archiveInboxNote, moveInbox, triageInboxNote, unarchiveInboxNote } from "@/lib/api-client";
import { contentView } from "@/lib/content-model-client";
import { kindLabel } from "@/lib/kind-meta";
import type { NoteRecord } from "@/lib/pages/inbox";
import { deleteInboxNote, restoreFromTrash } from "@/lib/tasks-client";
import { useDetailParam } from "@/lib/use-detail-param";
import { TASK, type ProcessForm } from "./note-forms";

export type NoteAction = "create" | "archive" | "delete" | "back";
const NO_REASON = "Archived from the Inbox without creating a task";

/** Where a kind can be filed, and what is chosen of that. */
export function domainOf({ kind, domain }: ProcessForm): { domains?: string[]; domain?: string } {
  const domains = contentView().captureDomains[kind];
  return { domains, domain: domains?.includes(domain) ? domain : domains?.[0] };
}

export function useNoteActions(note: NoteRecord) {
  const router = useRouter();
  const record = useContext(RecordContext);
  const { change, busy, error } = useChange();
  const { open } = useDetailParam("note", { shallow: true });
  const [last, setLast] = useState<NoteAction | null>(null);
  /** The note is still the open one. */
  const here = useRef(false);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  const name = `“${note.title}”`;
  const run = async (action: NoteAction, words: string, send: () => Promise<unknown>) => {
    if (busy) return false;
    setLast(action);
    return change(send, `${name} ${words}`);
  };
  const leave = () => { if (here.current) record?.leave(); };

  return {
    /** What is on its way, and what went wrong with the last one. */
    busy: busy ? last : null,
    failed: error !== null && !busy && last ? { action: last, why: error } : null,

    async create(form: ProcessForm, title: string, project: string) {
      let made = { what: "a task", href: "/tasks" };
      let warning: string | undefined;
      let another = false;
      const done = await run("create", "was not processed", async () => {
        if (form.kind === TASK) {
          const { tasks, warning: stays, repeated } = await triageInboxNote(note.file, { title, ...(project ? { project } : {}) });
          warning = stays;
          another = Boolean(repeated && tasks[0]?.title !== title);
          if (tasks[0]) made = { ...made, href: `/tasks?task=${encodeURIComponent(tasks[0].id)}` };
          return;
        }
        const { id, warning: stays } = await moveInbox({ id: note.file, toKind: form.kind, toSlug: form.slug.trim() || undefined, toDomain: domainOf(form).domain });
        warning = stays;
        made = { what: kindLabel(form.kind), href: `/library?item=${encodeURIComponent(id)}` };
      });
      const action = { label: "Open", onSelect: () => router.push(made.href) };
      // It is made, and the note still waits: what is typed stays for the next try.
      if (done && warning) {
        toast(`${name} became ${made.what}. ${warning}`, { tone: "error", action });
        return false;
      }
      // Somebody else was first, with another title: what is typed here is in no task, and stays where it can be copied.
      if (done && another) {
        toast(`${name} had already become ${made.what}. Nothing was created again, and your title is not in it.`, { tone: "error", action });
        return false;
      }
      if (done && !here.current) toast(`${name} became ${made.what}`, { action });
      return done;
    },

    archive: (reason: string) => run("archive", "was not archived", async () => {
      const { archivedAs } = await archiveInboxNote(note.file, reason.trim() || NO_REASON);
      const undo = (): Promise<boolean> => change(async () => {
        await unarchiveInboxNote(archivedAs);
        toast(`${name} is back in the Inbox`);
      }, `${name} is still archived`, undefined, () => void undo());
      toast(`${name} is archived`, { action: { label: "Undo", onSelect: () => void undo() } });
      leave();
    }),

    back: () => run("back", "is still archived", async () => {
      const { restored } = await unarchiveInboxNote(note.file);
      toast(`${name} is back in the Inbox`);
      // It has another address now where the one in the page names its place in the archive, or a later note took its name.
      if (here.current && restored !== record?.id) open(restored);
    }),

    remove: () => run("delete", "was not deleted", async () => {
      const { trashedAs } = await deleteInboxNote(note.file);
      const undo = (): Promise<boolean> => change(async () => {
        await restoreFromTrash("note", trashedAs);
        toast(`${name} is back`);
      }, `${name} is still in the trash`, undefined, () => void undo());
      toast(`${name} is in the trash`, { action: { label: "Undo", onSelect: () => void undo() } });
      leave();
    }),
  };
}
export type NoteActions = ReturnType<typeof useNoteActions>;
