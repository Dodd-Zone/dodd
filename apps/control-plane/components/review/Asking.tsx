"use client";

// What can still be asked for at a decision in Review's History: one line that says what the press does, and a question that has to be
// answered first. What was typed is kept in this browser until it is sent. Pinned by e2e/specs/38-review-history.spec.mjs.

import { useContext, useEffect, useRef, useState } from "react";
import { Button, Field, InlineAlert, Textarea } from "@dodd/ui";
import { RecordContext, useChange } from "@/components/page/record-context";
import { RecordFooter } from "@/components/page/DraftBar";
import { useKeptText } from "@/components/shell/leave-guard";
import { toast } from "@/components/shell/ToastHost";
import { damagedList } from "@/lib/review-decision";
import type { ReviewSent } from "@/lib/review-history";
import { afterSending, forgetTyped, useTyped } from "@/lib/typed-text";
import { visible } from "@/lib/unseen";

interface AskingProps {
  /** The name under which the text is kept. */
  name: string;
  label: string;
  busyLabel: string;
  /** What the press does, in a sentence. */
  effect: string;
  question: string;
  maxLength: number;
  /** Why it can't be sent without an answer: "It needs a reason". */
  needs: string;
  busy: boolean;
  error: string | null;
  /** The exact words of a fault that `error` says plainly, and what they are about. */
  details?: { name: string; reason: string } | null;
  /** True when it is done: then the text goes. */
  onSend: (text: string) => Promise<boolean>;
}

export function Asking({ name, label, busyLabel, effect, question, maxLength, needs, busy, error, details, onSend }: AskingProps) {
  const { current } = useContext(RecordContext)!;
  const [text, setText] = useTyped(name, "");
  const [open, setOpen] = useState(Boolean(text));
  const button = useRef<HTMLButtonElement>(null);
  useKeptText(Boolean(text.trim()));
  const sendIt = async () => {
    if (!text.trim() || !(await onSend(text.trim()))) return;
    setText(afterSending(text, ""));
    setOpen(false);
  };
  return (
    <div className="rq-asking">
      {open ? <Field label={question}><Textarea rows={2} maxLength={maxLength} autoFocus={!text} value={text} readOnly={busy} onChange={(e) => setText(e.target.value)} /></Field> : null}
      {error ? <InlineAlert tone="error" text={error} sources={details ? [details] : undefined} /> : null}
      <div data-part="press">
        <p className="rq-line rq-by">{effect}</p>
        <div data-part="buttons">
          {open ? <Button variant="quiet" disabledReason={busy ? "It is being sent" : undefined} onClick={() => { setOpen(false); button.current?.focus(); }}>Cancel</Button> : null}
          <Button ref={button} busy={busy} busyLabel={busyLabel} disabledReason={!current ? "What you see is from before" : open && !text.trim() ? needs : undefined} onClick={() => (open ? void sendIt() : setOpen(true))}>{label}</Button>
        </div>
      </div>
    </div>
  );
}

/** The name of the place that was typed for an idea. */
const placeOf = (cid: string) => `done:${cid}`;

/** Closes an idea that became an issue or a task once it is built. Only as it is shown here: one that was changed or closed elsewhere stays as it is. */
export function MarkDone({ sent: { cid, as, expectedSent } }: { sent: ReviewSent }) {
  const { footer } = useContext(RecordContext)!;
  const { change, busy, error } = useChange();
  const [details, setDetails] = useState<AskingProps["details"]>(null);
  const mark = async (note: string) => {
    const title = footer?.closest(".dodd-panel")?.querySelector<HTMLElement>("h2[tabindex='-1']");
    setDetails(null); // of the press before
    const marked = await change(async () => {
      const res = await fetch("/api/proposals", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ cid, action: "done", note, expectedSent }) });
      const said = res.ok ? undefined : ((await res.json().catch(() => null)) as { error?: string } | null)?.error, damaged = damagedList(said);
      setDetails(damaged && { name: "Ideas", reason: damaged.details });
      if (!res.ok) throw new Error(damaged?.message ?? said ?? `The dashboard answered with an error (${res.status}).`);
      forgetTyped(placeOf(cid)); // before the record is read again: what is still typed by then was not saved
      toast("Idea marked as done");
    }, "The idea was not marked as done");
    // The button goes with it, also when the idea was closed elsewhere. Whoever has gone on meanwhile stays there.
    if (title?.isConnected && (!document.activeElement || document.activeElement === document.body)) title.focus({ preventScroll: true });
    return marked;
  };
  return (
    <Asking
      name={placeOf(cid)} label="Mark as done" busyLabel="Marking…" question="Where was it built?" maxLength={800} needs="It needs the place"
      effect={`Closes the idea as built. Its ${as} stays as it is.`} busy={busy} error={error} details={details} onSend={mark}
    />
  );
}

/** What was typed for an idea that was closed elsewhere before it was sent. `said`: the texts that are kept with the idea. */
export function NotMarked({ cid, said }: { cid: string; said: readonly string[] }) {
  const [text, setText] = useTyped(placeOf(cid), "");
  // It was saved, and only the answer was lost.
  const saved = Boolean(text) && said.includes(visible(text.trim()));
  useEffect(() => { if (saved) forgetTyped(placeOf(cid)); }, [saved, cid]);
  return text.trim() && !saved ? (
    <RecordFooter>
      <InlineAlert tone="warning" text={`This idea was closed elsewhere. What you typed was not saved: “${text.trim()}”`} action={<Button variant="quiet" onClick={() => setText("")}>Discard it</Button>} />
    </RecordFooter>
  ) : null;
}
