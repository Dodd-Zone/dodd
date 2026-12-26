"use client";

// The conversation on a task: the owner's comments, written here, and the agents'. The owner can write on every task: that is how to talk
// to an agent about its own. What is typed stays in this browser until it is sent, and one on its way stands in the list, not in the field.
// Once saved it stands there as saved, also while the task is still being read again. Where no answer came, a reading of the task begun after
// that says whether it was saved; until one succeeds, the list says it isn't known.

import Link from "next/link";
import { useContext, useEffect, useRef, useState } from "react";
import { Button, Field, InlineAlert, PanelSection, Textarea, TextLink, Time, timeWords } from "@dodd/ui";
import { RecordContext, useChange } from "@/components/page/record-context";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import { RenderedDocument } from "@/components/ui/RenderedDocument";
import type { RecordView } from "@/lib/pages/record-view";
import type { TaskRecord } from "@/lib/pages/task";
import { addTaskComment, ApiError, type TaskComment } from "@/lib/tasks-client";
import { LOST_MS, tabId, useTyped } from "@/lib/typed-text";

/** The tasks with a comment on its way from this window. One that a reload has cut off is on no way any more. */
const sending = new Set<string>();
/** A comment on its way: from which tab and since when, the time after which it was written, and whether its answer was lost. */
const NONE = { text: "", tab: "", since: 0, seen: "", lost: false };
export function TaskComments({ record: { task, comments, asOf }, ...at }: { record: RecordView<TaskRecord>; level: 2 | 3 }) {
  const { change, busy, error, forget } = useChange();
  const timeZone = useWorkspaceZone() ?? "UTC";
  const [text, setText] = useTyped(`comment:${task.id}`, "");
  const [out, setOut] = useTyped(`comment-out:${task.id}`, NONE);
  /** One was not saved, and its text is in the field again: kept with the text, for the task opened again and for another tab. */
  const [back, setBack] = useTyped(`comment-back:${task.id}`, false);
  /** Saved from here, and not in what the page has read yet. */
  const [fresh, setFresh] = useState<readonly TaskComment[]>([]);
  if (fresh.some((mine) => comments?.some((c) => c.id === mine.id))) setFresh(fresh.filter((mine) => !comments?.some((c) => c.id === mine.id)));
  const now = Math.max(Date.parse(asOf), ...[...(comments ?? []), ...fresh].map((c) => Date.parse(c.at) || 0));

  /** Back into the field, before what was typed since. */
  const putBack = (sent: string) => {
    setOut(NONE);
    setBack(true);
    setText((since) => (since.trim() ? `${sent}\n\n${since}` : sent));
  };
  const record = useContext(RecordContext);
  const current = record?.current ?? true;
  /**
   * The comment for which a reading was begun once it was open what became of it, and the one for which that reading is back. The second is a
   * state: an effect of a drawing before can still run once the reading is back, and it sees the comments from before.
   */
  const asked = useRef(0);
  const [answered, setAnswered] = useState(0);
  /** Nobody waits for its answer here, and the task can't be read. */
  const unknown = Boolean(out.text) && !sending.has(task.id) && (!current || comments === null);
  // The answer never came: it was written if it is in the list, and is typed text again if not. Only a reading begun after the answer was
  // lost, or in another tab after the wait, says so: an older one may be from before it was written.
  useEffect(() => {
    if (!out.text || sending.has(task.id)) return;
    if (asked.current !== out.since) {
      // By a timer also where there is nothing to wait for: the record can be read once its hook, around this, has begun.
      const later = setTimeout(() => {
        asked.current = out.since;
        void record?.read().then(() => setAnswered(out.since));
      }, Math.max(0, out.tab === tabId() ? 0 : out.since + LOST_MS - Date.now()));
      return () => clearTimeout(later);
    }
    if (answered !== out.since || !current || !comments) return;
    // By its time: an older one with the same words is another one, also where the list couldn't be read when this one was sent.
    if (comments.some((c) => c.author.kind === "me" && c.text === out.text && c.at >= out.seen)) {
      setOut(NONE);
      setSaid("Comment saved");
      forget(); // the answer was lost, not the comment
    } else putBack(out.text);
  });

  const field = useRef<HTMLTextAreaElement>(null);
  /** Pressed with nothing written, and what is said once a comment is saved, for whoever can't see it come into the list. */
  const [empty, setEmpty] = useState(false);
  const [said, setSaid] = useState("");

  const send = async () => {
    const words = text.trim();
    if (out.text) return void (unknown && record?.read()); // the one before is decided first
    setEmpty(!words);
    setSaid("");
    if (!words) return field.current?.focus();
    const since = Date.now();
    sending.add(task.id);
    // After every comment that is known by now: one with the same words, sent just before, is not this one.
    const seen = [...(comments ?? []), ...fresh].reduce((last, c) => (c.author.kind === "me" && c.at >= last && Date.parse(c.at) ? new Date(Date.parse(c.at) + 1).toISOString() : last), asOf);
    setOut({ text: words, tab: tabId(), since, seen, lost: false });
    setText("");
    setBack(false);
    let refused = false;
    const sent = await change(
      () => addTaskComment(task.id, words).then((saved) => {
        // The change lasts until the task is read again, which can take a while. The comment is saved now.
        sending.delete(task.id);
        setFresh((others) => [...others, saved]);
        setOut(NONE);
        setSaid("Comment saved");
      }, (err: unknown) => {
        refused = err instanceof ApiError && err.status < 500;
        throw err;
      }),
      // For whoever has left the task by then. Only a refusal says that nothing was saved.
      () => (refused ? `Your comment on “${task.title}” was not saved` : `It isn’t known whether your comment was saved, so look at the comments of “${task.title}”`),
    );
    if (sent) return;
    sending.delete(task.id);
    asked.current = since; // change() has read the task again, after the answer was lost
    setAnswered(since);
    // Written down, so that a task opened again meanwhile draws itself anew and reads for itself.
    setOut((now) => (now.since === since ? { ...now, lost: true } : now));
  };

  return (
    <PanelSection title="Comments" count={comments ? comments.length + fresh.length : null} {...at}>
      {comments === null ? <p className="dodd-none">They can&apos;t be read.</p> : comments.length || fresh.length || out.text ? null : <p className="dodd-none">None yet.</p>}
      {comments?.length || fresh.length || out.text ? (
        <ol className="dodd-task-comments">
          {comments?.map((c) => {
            const who = c.author.kind === "me" ? "Me" : c.author.name;
            // The name of the link says whose session it is and when: in a list of links they would all be the same.
            const session = ["Session", who, timeWords({ value: c.at, now, timeZone })?.exact].filter(Boolean).join(", ");
            return (
              <li key={c.id}>
                <p data-part="who">
                  <strong>{who}</strong>
                  <Time value={c.at} now={now} timeZone={timeZone} format="ago" />
                  {c.session ? <TextLink as={Link} href={`/sessions?id=${encodeURIComponent(c.session)}`} label="Session" aria-label={session} /> : null}
                </p>
                <RenderedDocument html={c.html} headingLevel={4} />
              </li>
            );
          })}
          {fresh.map((c) => <li key={c.id}><p data-part="who"><strong>Me</strong><Time value={c.at} now={now} timeZone={timeZone} format="ago" /></p><p data-part="text">{c.text}</p></li>)}
          {out.text ? <li data-part="out"><p data-part="who"><strong>Me</strong><span role="status">{unknown ? "Not known if it was saved: the task can’t be read" : "Sending…"}</span></p><p data-part="text">{out.text}</p></li> : null}
        </ol>
      ) : null}
      <div className="dodd-task-form">
        <Field label="Add a comment" error={empty && !text.trim() ? "Write a comment first." : undefined}>
          <Textarea
            ref={field} rows={Math.min(8, Math.max(2, text.split("\n").length))} value={text}
            onChange={(e) => {
              setEmpty(false);
              setText(e.target.value);
              if (!e.target.value.trim()) setBack(false);
            }}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                e.preventDefault();
                void send();
              }
            }}
          />
        </Field>
        {back && !busy && !out.text ? <InlineAlert tone="error" text={`Not saved${error ? `: ${error.replace(/\.$/, "")}` : ""}. Your text is in the field again.`} /> : null}
        <div><Button busy={Boolean(out.text) && !unknown} busyLabel="Sending…" onClick={() => void send()}>Comment</Button></div>
        <span className="sr-only" role="status">{said}</span>
      </div>
    </PanelSection>
  );
}
