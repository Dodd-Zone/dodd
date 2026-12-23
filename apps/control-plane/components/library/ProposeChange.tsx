"use client";

// "Propose a change" on a source (frames 0138 and 0140): the whole text in an editor and a reason.
// It prepares a proposal with the engine's `propose` and opens its review page; nothing is applied,
// committed or pushed here. ProposePanel is the markup without the router, so
// scripts/source-reader.selftest.ts can render it.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button as KitButton, InlineAlert } from "@dodd/ui";
import { askDiscard } from "@/components/shell/AppDialog";
import { leave, useKeptText } from "@/components/shell/leave-guard";
import { toast } from "@/components/shell/ToastHost";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { proposeBody } from "@/lib/source-proposals";
import { afterSending, useTyped } from "@/lib/typed-text";

export function ProposePanel({ open, onToggle, draft, onDraft, reason, onReason, changed, busy, message, onSubmit, openCount, onRestart, onDiscard }: {
  open: boolean; onToggle: () => void; draft: string; onDraft: (v: string) => void; reason: string; onReason: (v: string) => void;
  changed: boolean; busy: boolean; message: string; onSubmit: () => void; openCount: number;
  /** The document has changed since the draft was begun: drops the draft and starts from what stands there now. */
  onRestart?: () => void;
  /** Throws away what is typed. Without it nothing is. */
  onDiscard?: () => void;
}) {
  const why = busy ? "Preparing: wait for the result." : onRestart ? "The document has changed since you began." : !changed ? "Change the text first." : !reason.trim() ? "Say why you are changing it." : null;
  return (
    <div className="src-change">
      <p>
        <Button variant="secondary" size="lg" aria-expanded={open} onClick={onToggle}>Propose a change</Button>{" "}
        <span className="c-field-hint">Nothing is applied: this prepares a proposal you review and apply on its own page.</span>
      </p>
      {open && (
        <div className="src-editor">
          {onRestart && <InlineAlert tone="warning" text="This document has changed since you began to write, so your text can't be proposed: it starts from the old version. Copy what you need, then start again." action={<Button onClick={onRestart}>Start from the new version</Button>} />}
          {openCount > 0 && <p role="note" className="rv-note">{openCount} open proposal{openCount === 1 ? "" : "s"} already start{openCount === 1 ? "s" : ""} from this source. A second one is based on the same current text: review the open one first.</p>}
          <Field label="New text" hint="The whole document, as it should read after the change.">
            {(p) => <textarea {...p} className="src-text" rows={16} spellCheck={false} value={draft} onChange={(e) => onDraft(e.target.value)} />}
          </Field>
          <Field label="Reason" required>
            {(p) => <input {...p} maxLength={2000} value={reason} onChange={(e) => onReason(e.target.value)} />}
          </Field>
          <p><Button variant="primary" size="lg" disabled={!!why} reason={why} onClick={onSubmit}>{busy ? "Preparing…" : "Prepare proposal"}</Button></p>
          {!onRestart && !busy && <KitButton variant="quiet" onClick={onDiscard} disabledReason={onDiscard ? undefined : "Nothing is typed yet"}>Discard</KitButton>}
          {message && <p role="alert">{message}</p>}
        </div>
      )}
    </div>
  );
}

/** What is typed, and the document as it was when that began. */
const NOTHING = { digest: "", before: "", text: "", reason: "" };

/** `now`: the document as it was read last, null when it can't be edited; `instead` then says why. What is typed stays in this browser until its
 *  proposal is prepared or it is discarded, whatever is read and wherever somebody goes. */
export function ProposeChange({ project, sourceId, now, instead, openCount }: { project: string; sourceId: string; now: { digest: string; text: string } | null; instead: ReactNode; openCount: number }) {
  const [typed, setTyped] = useTyped(`propose:${project}:${sourceId}`, NOTHING);
  const begun = typed.digest !== "";
  const from = begun ? { digest: typed.digest, text: typed.before } : now;
  const draft = begun ? typed.text : now?.text ?? "";
  const { reason } = typed;
  // Text from before stands open, so that it is seen.
  const [toggled, setOpen] = useState<boolean | null>(null);
  const open = toggled ?? begun;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const router = useRouter();
  const here = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => { here.current = false; };
  }, []);
  useKeptText(begun);
  const changed = draft !== (from?.text ?? "");
  const change = (part: { text: string } | { reason: string }) => setTyped((was) => {
    const next = { ...(was.digest || !now ? was : { digest: now.digest, before: now.text, text: now.text, reason: "" }), ...part };
    return next.text === next.before && !next.reason ? NOTHING : next;
  });
  async function submit() {
    if (!from || !changed || !reason.trim() || busy) return;
    setBusy(true); setMessage("");
    let failed = "";
    try {
      const response = await fetch("/api/knowledge-updates", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(proposeBody({ project, sourceId, digest: from.digest, text: draft, reason })) });
      const result = await response.json();
      if (!response.ok) failed = result.error || "The proposal could not be prepared. Reload the source before retrying.";
      else {
        setTyped(afterSending(typed, NOTHING));
        const review = `/review/updates?${new URLSearchParams({ project, proposalId: result.id })}`;
        if (here.current) router.push(review);
        else toast("Your proposal is ready", { action: { label: "Open", onSelect: () => leave(() => router.push(review), new URL(review, window.location.href)) } });
      }
    } catch { failed = "The result could not be confirmed. Check the Review page before preparing it again."; }
    setBusy(false);
    if (!failed) return;
    if (here.current) setMessage(failed);
    else toast(`Your text is kept, but no proposal was prepared: ${failed}`, { tone: "error" });
  }
  async function drop(title: string) {
    if (!(await askDiscard("Your text and your reason are not kept.", { title, confirmLabel: "Discard my text", cancelLabel: "Keep my text" }))) return;
    setTyped(NOTHING);
    setMessage("");
    setOpen(true);
  }
  if (!now && !begun) return instead;
  const moved = begun && now && now.digest !== from?.digest;
  return <ProposePanel open={open} onToggle={() => setOpen(!open)} draft={draft} onDraft={(text) => change({ text })} reason={reason} onReason={(reason) => change({ reason })} changed={changed} busy={busy} message={message} onSubmit={submit} openCount={openCount} onRestart={moved ? () => void drop("Start from the new version?") : undefined} onDiscard={begun ? () => void drop("Discard this change?") : undefined} />;
}
