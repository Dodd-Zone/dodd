"use client";

// Lessons or activation are paused: nothing is approved on this machine, or the record of it is damaged. The set that ends this is opened here and read,
// and only there it is approved, with the digests it was shown with (lib/data/review-queue.ts).

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { Button, Checkbox, CodeBlock, InlineAlert, Tag } from "@dodd/ui";
import { refreshWhenBack } from "@/components/page/use-refresh";
import { leave } from "@/components/shell/leave-guard";
import { toast } from "@/components/shell/ToastHost";
import { requestOf, sendDecision } from "@/lib/review-decision";
import { stepsLeft } from "@/lib/review-paused";
import type { ReviewNotice } from "@/lib/review-queue";

export function PausedNotice({ notice: { kind, title, why, effect, set, actions: [action] }, focusAfter }: { notice: ReviewNotice; focusAfter: RefObject<HTMLElement | null> }) {
  const router = useRouter();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The tick belongs to the set that was read: another one is read again.
  const shown = JSON.stringify([set, action?.call]);
  const [read, setRead] = useState<string | null>(null);
  const live = useRef(false), n = set.approve.length;
  const steps = stepsLeft(kind, set.waiting);
  /** The person is still on this page: an answer that comes later takes them nowhere else. */
  const here = useRef(false);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  const approve = async () => {
    if (!action || read !== shown || live.current) return;
    live.current = true;
    setBusy(true);
    setError(null);
    const outcome = await sendDecision(action, requestOf(action, { checks: [], note: "", text: "" }, { target: null, posting: null }), action.effect);
    live.current = false;
    setBusy(false);
    if (outcome.state === "applied" || outcome.state === "already") {
      if (outcome.state === "already") toast("This set was already approved. Nothing was written again.");
      else if (outcome.heed) toast(outcome.message, { tone: "error" });
      else if (steps) toast(steps.ids.length === 1 ? "Approved the set. Now approve the lesson, which opens here." : "Approved the set. Now approve each new lesson in this list.");
      else toast(n ? `Approved the ${n === 1 ? "one" : n} shown. Agents get what is in the set from now on.` : "Approved. Each new skill, check or app waits here for its own approval.");
      focusAfter.current?.focus({ preventScroll: true }); // the notice goes with the next reading
      // The second step, offered at once: the lesson that the set left out.
      if (steps?.ids.length === 1 && here.current) {
        const query = new URLSearchParams(window.location.search); // the list keeps its filter
        query.set("item", `lesson:${steps.ids[0]}`);
        const to = `/review?${query}`;
        leave(() => router.push(to), new URL(to, window.location.href));
      }
    } else setError(outcome.state === "failed" ? outcome.message : "No answer came, so it is not known whether the set was approved. The page is read again.");
    void refreshWhenBack(router);
  };
  return (
    <>
      <InlineAlert tone="warning" text={[`${title}. ${why} ${effect}`, steps?.words].filter(Boolean).join(" ")} action={<Button aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}>{open ? "Hide the set" : "Look at the set"}</Button>} />
      {open ? (
        <section id={id} className="rq-set" aria-label={`What would be approved: ${title}`}>
          <p className="rq-line">{set.remark}</p>
          {set.approve.length ? (
            <ul className="rq-list">
              {set.approve.map((a) => (
                <li key={a.id}>
                  <Tag kind="kind" label={a.kind} /> <b dir="auto">{a.name}</b> <span>{a.note}</span>
                  {a.commands.map((c, i) => <CodeBlock key={`${i} ${c.label}`} name={c.label} code={c.command} numbers={false} />)}
                </li>
              ))}
            </ul>
          ) : <p className="rq-line">There is nothing in it yet.</p>}
          {set.waiting.length ? (
            <>
              <p className="rq-line">Not in this set, and approved one by one later:</p>
              <ul className="rq-list">{set.waiting.map((w, i) => <li key={`${i} ${w.name}`}><b dir="auto">{w.name}</b> <span>{w.reason}</span></li>)}</ul>
            </>
          ) : null}
          {action ? (
            <>
              <Checkbox label="I reviewed this set" checked={read === shown} disabled={busy} onChange={(e) => setRead(e.target.checked ? shown : null)} />
              <div className="rq-approve">
                <Button variant="primary" busy={busy} busyLabel="Approving…" disabledReason={read === shown ? undefined : "Review the set first"} onClick={() => void approve()}>{action.label}</Button>
                <span>{action.effect}</span>
              </div>
            </>
          ) : null}
        </section>
      ) : null}
      {error ? <InlineAlert tone="error" text={error} /> : null}
    </>
  );
}
