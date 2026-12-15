"use client";

// The conversation on a task: your comments ("me", typed here) and the
// agents' (written through MCP or the API, under their name), oldest first.
// An agent's comment links to the Claude session it came from. New comments
// from agents show up while the panel is open (it re-reads every 20 s).

import { useCallback, useEffect, useRef, useState } from "react";
import { addTaskComment, listTaskComments, type TaskComment } from "@/lib/tasks-client";
import { SafeMarkdown } from "@/components/ui/SafeMarkdown";
import { ageLabel } from "@/lib/page-format";

const POLL_MS = 20_000;

export function TaskComments({ taskId }: { taskId: string }) {
  const [comments, setComments] = useState<TaskComment[] | null>(null);
  const [text, setText] = useState("");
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

  async function send() {
    const v = text.trim();
    if (!v || busy) return;
    setBusy(true);
    setError(null);
    try {
      const c = await addTaskComment(taskId, v);
      setComments((cs) => [...(cs ?? []), c]);
      setText("");
      setTimeout(() => endRef.current?.scrollIntoView({ block: "nearest" }), 0);
    } catch (e) {
      setError(`Not saved: ${(e as Error).message}. Your text is still here.`);
    } finally {
      setBusy(false);
    }
  }

  // The composer is a sibling of the list, not inside it: it sticks to the foot of the scrolling panel
  // (tasks.css), so Comment is in view at any zoom instead of below a long note (V60-77).
  return (
    <>
    <section className="tc" aria-label="Comments">
      <div className="tk-field-label">
        Comments {comments?.length ? <span className="tk-dim">{comments.length}</span> : null}
      </div>
      {comments === null ? (
        <p className="tk-dim">Loading comments…</p>
      ) : comments.length === 0 ? (
        <p className="tk-dim tc-empty">No comments yet. Agents comment here with the task_comment tool; yours show as "me".</p>
      ) : (
        <ol className="tc-list">
          {comments.map((c) => (
            <li key={c.id} className="tc-item" data-author={c.author.kind}>
              <div className="tc-head">
                <span className="tc-who">{c.author.kind === "me" ? "me" : c.author.name}</span>
                {c.author.kind === "agent" ? <span className="tc-kind">agent</span> : null}
                <time className="tc-when" dateTime={c.at} title={new Date(c.at).toLocaleString()}>
                  {ageLabel(c.at)}
                </time>
                {c.session ? (
                  <a className="tc-session" href={`/sessions?id=${encodeURIComponent(c.session)}`} title="Open the session this came from">
                    session {c.session.slice(0, 8)}
                  </a>
                ) : null}
              </div>
              <SafeMarkdown text={c.text} />
            </li>
          ))}
        </ol>
      )}
      <div ref={endRef} />
    </section>
    <div className="tc-composer">
      <div className="tc-compose">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
              e.preventDefault();
              void send();
            }
          }}
          rows={Math.min(8, Math.max(2, text.split("\n").length))}
          placeholder="Add a comment (Ctrl+Enter to send)"
          aria-label="Add a comment"
          disabled={busy}
        />
        <button type="button" className="btn tiny" onClick={() => void send()} disabled={busy || !text.trim()}>
          {busy ? "Sending…" : "Comment"}
        </button>
      </div>
      {error ? (
        <p className="tk-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
    </>
  );
}
