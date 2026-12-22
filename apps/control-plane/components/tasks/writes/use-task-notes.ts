"use client";

// The notes as typed, the saved notes they were typed over, and the draft this browser keeps in between.

import { useCallback, useEffect, useRef, useState } from "react";
import { readDraft, sameNotes, writeDraft } from "@/components/tasks/writes/task-draft";
import type { Task } from "@/lib/tasks-client";

export function useTaskNotes(id: string, initial: Task | null) {
  // The notes as typed, and the saved notes they were typed over. They differ while a draft is unsent.
  // A stored draft brings its base, so a conflict shown before a reload is still one after it.
  const [stored] = useState(() => readDraft(id));
  const [body, setBodyState] = useState(() => stored?.text ?? initial?.body ?? "");
  const [base, setBaseState] = useState(() => stored?.base ?? initial?.body ?? "");
  const bodyRef = useRef(body);
  const baseRef = useRef(base);
  const baseKnown = useRef(stored?.base != null);
  // The stored draft text this editor wrote (or found), and whether it is still on the page: a reply that lands
  // after the editor closed, or a save of notes another editor of this task stored since, leaves storage alone.
  const owned = useRef<string | null>(stored?.text ?? null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  /** Set the notes (and their base). `persist` false leaves the stored draft alone: another tab may own it. */
  const setNotes = useCallback(
    (text: string, nextBase?: string, persist = true) => {
      bodyRef.current = text;
      setBodyState(text);
      if (nextBase !== undefined) {
        baseRef.current = nextBase;
        setBaseState(nextBase);
      }
      if (!persist) return;
      if (!sameNotes(text, baseRef.current)) {
        if (!alive.current) return; // a closed editor stores no draft
        writeDraft(id, { text, base: baseRef.current });
        owned.current = text;
      } else {
        // Saved (also by a reply that lands after the editor closed): drop the draft this editor stored, if it is still there.
        if (readDraft(id)?.text === owned.current) writeDraft(id, null);
        owned.current = null;
      }
    },
    [id],
  );
  const dirty = !sameNotes(body, base);
  const notesRef = useRef<HTMLTextAreaElement>(null);
  return { body, base, bodyRef, baseRef, baseKnown, notesRef, dirty, setNotes };
}

export type TaskNotesState = ReturnType<typeof useTaskNotes>;
