"use client";

// The conversation on a task: the owner's comments, written here, and the agents'. The owner can write on every task: that is how to talk
// to an agent about its own. What is typed stays in this browser until it is sent, and one on its way stands in the list, not in the field.

import Link from "next/link";
import { useEffect } from "react";
import { Button, Document, Field, InlineAlert, PanelSection, Textarea, TextLink, Time } from "@dodd/ui";
import { useChange } from "@/components/page/record-context";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import type { RecordView } from "@/lib/pages/record-view";
import type { TaskRecord } from "@/lib/pages/task";
import { addTaskComment } from "@/lib/tasks-client";
import { useTyped } from "@/lib/typed-text";

/** The tasks with a comment on its way from this window. One that a reload has cut off is on no way any more. */
const sending = new Set<string>();

export function TaskComments({ record: { task, comments, asOf }, ...at }: { record: RecordView<TaskRecord>; level: 2 | 3 }) {
  const { change, busy, error } = useChange();
  const timeZone = useWorkspaceZone() ?? "UTC";
  const [text, setText] = useTyped(`comment:${task.id}`, "");
  const [out, setOut] = useTyped(`comment-out:${task.id}`, "");
  const now = Math.max(Date.parse(asOf), ...(comments ?? []).map((c) => Date.parse(c.at) || 0));

  /** Back into the field, before what was typed since. */
  const putBack = (sent: string) => {
    setOut("");
    setText((since) => (since.trim() ? `${sent}\n\n${since}` : sent));
  };
  // The answer never came: it was written if it is in the list, and is typed text again if not.
  useEffect(() => {
    if (!out || sending.has(task.id) || !comments) return;
    if (comments.some((c) => c.author.kind === "me" && c.text === out)) setOut("");
    else putBack(out);
  });

  const send = async () => {
    const words = text.trim();
    if (!words || out) return;
    sending.add(task.id);
    setOut(words);
    setText("");
    const sent = await change(() => addTaskComment(task.id, words), `Your comment on “${task.title}” was not saved`);
    sending.delete(task.id);
    if (sent) setOut("");
    else putBack(words);
  };

  return (
    <PanelSection title="Comments" count={comments ? comments.length : null} {...at}>
      {comments === null ? <p className="dodd-none">They can&apos;t be read.</p> : comments.length || out ? null : <p className="dodd-none">None yet.</p>}
      {comments?.length || out ? (
        <ol className="dodd-task-comments">
          {comments?.map((c) => (
            <li key={c.id}>
              <p data-part="who">
                <strong>{c.author.kind === "me" ? "Me" : c.author.name}</strong>
                <Time value={c.at} now={now} timeZone={timeZone} format="ago" />
                {c.session ? <TextLink as={Link} href={`/sessions?id=${encodeURIComponent(c.session)}`} label="Session" /> : null}
              </p>
              <Document html={c.html} headingLevel={4} />
            </li>
          ))}
          {out ? <li data-part="out"><p data-part="who"><strong>Me</strong><span role="status">Sending…</span></p><p data-part="text">{out}</p></li> : null}
        </ol>
      ) : null}
      <div className="dodd-task-form">
        <Field label="Add a comment">
          <Textarea
            rows={Math.min(8, Math.max(2, text.split("\n").length))} value={text} onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                e.preventDefault();
                void send();
              }
            }}
          />
        </Field>
        {error && !busy ? <InlineAlert tone="error" text={`Not saved: ${error}. Your text is in the field again.`} /> : null}
        <div><Button busy={Boolean(out)} busyLabel="Sending…" onClick={() => void send()}>Comment</Button></div>
      </div>
    </PanelSection>
  );
}
