"use client";

// A task's comments: read, re-read every 20 s while the panel is open, and send yours. What you type is kept until it is sent.

import { useCallback, useEffect, useRef, useState } from "react";
import { addTaskComment, listTaskComments, type TaskComment } from "@/lib/tasks-client";
import { afterSending, useTyped } from "@/lib/typed-text";

const POLL_MS = 20_000;

export function useTaskComments(taskId: string) {
  const [comments, setComments] = useState<TaskComment[] | null>(null);
  const [text, setText] = useTyped(`comment:${taskId}`, "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      const r = await listTaskComments(taskId);
      setComments(r.comments);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [taskId]);

  useEffect(() => {
    setComments(null);
    void load();
    const t = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(t);
  }, [load]);

  async function send(typed = text) {
    const v = typed.trim();
    if (!v || busy) return;
    setBusy(true);
    setError(null);
    try {
      const c = await addTaskComment(taskId, v);
      setComments((cs) => [...(cs ?? []), c]);
      setText(afterSending(typed, "")); // what was typed since is another comment
      setTimeout(() => endRef.current?.scrollIntoView({ block: "nearest" }), 0);
    } catch (e) {
      setError(`Not saved: ${(e as Error).message}. Your text is still here.`);
    } finally {
      setBusy(false);
    }
  }

  return { comments, text, setText, busy, error, send, endRef };
}
