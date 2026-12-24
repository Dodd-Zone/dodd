"use client";

// Several items of the queue at once: choosing lesson candidates and ideas to reject them with one reason, and closing the updates that can't be
// applied any more. What is sent and what became of it is lib/review-several.ts.

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Button, Checkbox, InlineAlert, InlineConfirm, TextField, type RegisterToolbarProps } from "@dodd/ui";
import { refreshWhenBack } from "@/components/page/use-refresh";
import { useKeptText } from "@/components/shell/leave-guard";
import { toast } from "@/components/shell/ToastHost";
import type { ReviewRow } from "@/lib/pages/review";
import { counted } from "@/lib/pages/words";
import type { ReviewQueueItem } from "@/lib/review-queue";
import { cameWords, chosenOf, closable, declineEach, notAmong, rejectChosen, type Came, type Chosen } from "@/lib/review-several";
import { afterSending, useTyped } from "@/lib/typed-text";

type Trouble = { text: string; sources: Came["named"] } | null;

/** One thing at a time, whatever is pressed twice, and what didn't go through stays on the page until it is hidden or tried again. */
function useOneAtATime() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [trouble, setTrouble] = useState<Trouble>(null);
  const live = useRef(false), here = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => { here.current = false; };
  }, []);
  const run = async <T extends Pick<Came, "done" | "named">>(of: number, word: string, send: () => Promise<T>): Promise<T | null> => {
    if (live.current) return null;
    live.current = true;
    setBusy(true);
    setTrouble(null);
    const came = await send();
    live.current = false;
    setBusy(false);
    void refreshWhenBack(router);
    if (came.done) toast(`${word} ${counted(came.done, "item")}`);
    if (came.named.length) {
      const text = cameWords(came, of);
      setTrouble({ text, sources: came.named.length > 1 ? came.named : [] });
      if (!here.current) toast(text, { tone: "error" }); // the page it was asked on is gone
    }
    return came;
  };
  return { busy, trouble, run, hide: () => setTrouble(null) };
}

export function useSeveral() {
  const { busy, trouble, run, hide } = useOneAtATime();
  /** null: nobody is choosing. */
  const [chosen, setChosen] = useState<readonly Chosen[] | null>(null);
  const [reason, setReason] = useTyped("review-several", "");
  const choosing = chosen !== null, n = chosen?.length ?? 0;
  useKeptText(choosing && Boolean(reason));

  const reject = async () => {
    if (!chosen?.length || !reason.trim()) return;
    const came = await run(n, "Rejected", () => rejectChosen(chosen, reason.trim()));
    if (!came) return;
    // The reason stays until everything is through: what isn't is still chosen, or is read and chosen again.
    if (came.named.length) return setChosen(came.left);
    setReason(afterSending(reason, ""));
    setChosen(null);
  };

  const toolbar = (found: readonly ReviewRow[]): Pick<RegisterToolbarProps, "onSelect" | "selection"> => ({
    onSelect: found.some((r) => r.item?.rejectTogether) ? () => { hide(); setChosen([]); } : undefined,
    selection: chosen && {
      count: n,
      children: (
        <>
          <TextField className="rq-reason" aria-label="Reason" placeholder="One reason for all of them" value={reason} onChange={(e) => setReason(e.target.value)} />
          <Button className="rq-reject" busy={busy} busyLabel="Rejecting…" disabledReason={!n ? "Choose at least one" : !reason.trim() ? "It needs a reason" : undefined} onClick={() => void reject()}>{n ? `Reject ${n}` : "Reject"}</Button>
        </>
      ),
      onCancel: () => {
        if (busy) return;
        hide();
        setChosen(null);
      },
    },
  });
  /** What stands at the start of a row while somebody chooses: a box, or its room where the item is decided by itself. */
  const pick = (item: ReviewQueueItem) => {
    const one = choosing && chosenOf(item);
    if (!choosing) return null;
    return (
      <span className="rq-pick">
        {one ? <Checkbox label={`Choose ${item.title}`} checked={chosen.some((c) => c.id === one.id)} disabled={busy} onChange={(e) => setChosen(e.target.checked ? [...chosen, one] : chosen.filter((c) => c.id !== one.id))} /> : null}
      </span>
    );
  };
  const notes = (found: readonly ReviewRow[]) => {
    const unseen = notAmong(chosen ?? [], found.flatMap((r) => r.item ?? []));
    return (
      <>
        {choosing ? <p className="rq-line rq-hint">Lesson candidates and ideas can be rejected together. Everything else is decided by itself.{unseen ? ` ${unseen} of the ${n} chosen ${unseen === 1 ? "isn't" : "aren't"} in the list you see.` : ""}</p> : null}
        {trouble ? <Troubled trouble={trouble} hide={hide} /> : null}
      </>
    );
  };
  return { choosing, toolbar, pick, notes };
}

function Troubled({ trouble: { text, sources }, hide }: { trouble: NonNullable<Trouble>; hide: () => void }) {
  return <InlineAlert tone="error" text={text} sources={sources} sourceNoun={["item", "items"]} action={<Button variant="quiet" onClick={hide}>Hide</Button>} />;
}

/**
 * What can only be closed: `all` stands above its rows and closes them with one press, after a question that says how many. What went wrong stands
 * there, too, and as `notes` at the top of the page once none of these rows is left.
 */
export function useDeclineAll() {
  const { busy, trouble, run, hide } = useOneAtATime();
  const notes = trouble ? <Troubled trouble={trouble} hide={hide} /> : null;
  const all = (rows: readonly ReviewRow[]) => {
    const items = closable(rows.flatMap((r) => r.item ?? []));
    const many = items.length > 1;
    if (!many && !busy && !notes) return null;
    return (
      <div className="rq-all">
        {many || busy ? (
          <InlineConfirm
            // Another set is another question.
            record={items.map((i) => i.id).join(" ")}
            tone="destructive" question={`Decline all ${items.length}? This closes them for good, and nothing more of them is written.`} confirmLabel={`Decline ${items.length}`} busy={busy} busyLabel="Declining…"
            trigger={<Button>{`Decline all ${items.length}`}</Button>}
            onConfirm={() => void run(items.length, "Declined", () => declineEach(items))}
          />
        ) : null}
        {notes}
      </div>
    );
  };
  return { all, notes };
}
