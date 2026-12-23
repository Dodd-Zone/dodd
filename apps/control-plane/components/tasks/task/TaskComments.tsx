"use client";

// The conversation on a task: the owner's comments, written here, and the agents'. The owner can write on every task: that is how to talk
// to an agent about its own. What is typed stays in this browser until it is sent, and one on its way stands in the list, not in the field.
// Where no answer came, a new reading of the task says whether it was saved; until one succeeds, the list says that it isn't known.

import Link from "next/link";
import { useContext, useEffect, useRef, useState } from "react";
import { Button, Document, Field, InlineAlert, PanelSection, Textarea, TextLink, Time } from "@dodd/ui";
import { RecordContext, useChange } from "@/components/page/record-context";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import type { RecordView } from "@/lib/pages/record-view";
import type { TaskRecord } from "@/lib/pages/task";
import { addTaskComment } from "@/lib/tasks-client";
import { LOST_MS, tabId, useTyped } from "@/lib/typed-text";

/** The tasks with a comment on its way from this window. One that a reload has cut off is on no way any more. */
const sending = new Set<string>();
/** A comment on its way: from which tab and since when, how many with the same words there were before it, and when that was read. */
const NONE = { text: "", tab: "", since: 0, before: 0, seen: "" };
export function TaskComments({ record: { task, comments, asOf }, ...at }: { record: RecordView<TaskRecord>; level: 2 | 3 }) {
  const { change, busy, error, forget } = useChange();
  const timeZone = useWorkspaceZone() ?? "UTC";
  const [text, setText] = useTyped(`comment:${task.id}`, "");
  const [out, setOut] = useTyped(`comment-out:${task.id}`, NONE);
  const same = (words: string) => (comments ?? []).filter((c) => c.author.kind === "me" && c.text === words).length;
  const now = Math.max(Date.parse(asOf), ...(comments ?? []).map((c) => Date.parse(c.at) || 0));

  /** Back into the field, before what was typed since. */
  const putBack = (sent: string) => {
    setOut(NONE);
    setText((since) => (since.trim() ? `${sent}\n\n${since}` : sent));
  };
  const [, lookAgain] = useState(0);
  const record = useContext(RecordContext);
  const current = record?.current ?? true;
  /** The comment that a new reading was asked for. */
  const askedFor = useRef(0);
  /** Nobody waits for its answer here, and the task can't be read. */
  const unknown = Boolean(out.text) && !sending.has(task.id) && (!current || comments === null);
  // The answer never came: it was written if it is in the list, and is typed text again if not.
  useEffect(() => {
    if (!out.text || sending.has(task.id) || !comments) return;
    const wait = out.tab === tabId() ? 0 : out.since + LOST_MS - Date.now();
    if (wait > 0) {
      const later = setTimeout(() => lookAgain((n) => n + 1), wait);
      return () => clearTimeout(later);
    }
    // Only a reading that succeeded says so, and only one from after the list it was sent from.
    if (!current) return;
    if (!(asOf > out.seen)) {
      if (askedFor.current !== out.since) {
        askedFor.current = out.since;
        void record?.read();
      }
      return;
    }
    if (same(out.text) > out.before) {
      setOut(NONE);
      forget(); // the answer was lost, not the comment
    } else putBack(out.text);
  });

  const send = async () => {
    const words = text.trim();
    if (out.text) return void (unknown && record?.read()); // the one before is decided first
    if (!words) return;
    sending.add(task.id);
    setOut({ text: words, tab: tabId(), since: Date.now(), before: same(words), seen: asOf });
    setText("");
    const sent = await change(() => addTaskComment(task.id, words), `Your comment on “${task.title}” was not saved`);
    sending.delete(task.id);
    if (sent) setOut(NONE);
    else lookAgain((n) => n + 1); // in the list, which has been read again by now
  };

  return (
    <PanelSection title="Comments" count={comments ? comments.length : null} {...at}>
      {comments === null ? <p className="dodd-none">They can&apos;t be read.</p> : comments.length || out.text ? null : <p className="dodd-none">None yet.</p>}
      {comments?.length || out.text ? (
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
          {out.text ? <li data-part="out"><p data-part="who"><strong>Me</strong><span role="status">{unknown ? "Not known if it was saved: the task can’t be read" : "Sending…"}</span></p><p data-part="text">{out.text}</p></li> : null}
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
        {error && !busy && !out.text ? <InlineAlert tone="error" text={`Not saved: ${error.replace(/\.$/, "")}. Your text is in the field again.`} /> : null}
        <div><Button busy={Boolean(out.text) && !unknown} busyLabel="Sending…" onClick={() => void send()}>Comment</Button></div>
      </div>
    </PanelSection>
  );
}
