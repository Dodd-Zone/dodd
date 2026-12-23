"use client";

// "Propose a change" on a source (frames 0138 and 0140): the whole text in an editor and a reason.
// It prepares a proposal with the engine's `propose` and opens its review page; nothing is applied,
// committed or pushed here. ProposePanel is the markup without the router, so
// scripts/source-reader.selftest.ts can render it.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useLeaveGuard } from "@/components/shell/leave-guard";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { proposeBody } from "@/lib/source-proposals";

export function ProposePanel({ open, onToggle, draft, onDraft, reason, onReason, changed, busy, message, onSubmit, openCount }: {
  open: boolean; onToggle: () => void; draft: string; onDraft: (v: string) => void; reason: string; onReason: (v: string) => void;
  changed: boolean; busy: boolean; message: string; onSubmit: () => void; openCount: number;
}) {
  const why = busy ? "Preparing: wait for the result." : !changed ? "Change the text first." : !reason.trim() ? "Say why you are changing it." : null;
  return (
    <div className="src-change">
      <p>
        <Button variant="secondary" size="lg" aria-expanded={open} onClick={onToggle}>Propose a change</Button>{" "}
        <span className="c-field-hint">Nothing is applied: this prepares a proposal you review and apply on its own page.</span>
      </p>
      {open && (
        <div className="src-editor">
          {openCount > 0 && <p role="note" className="rv-note">{openCount} open proposal{openCount === 1 ? "" : "s"} already start{openCount === 1 ? "s" : ""} from this source. A second one is based on the same current text: review the open one first.</p>}
          <Field label="New text" hint="The whole document, as it should read after the change.">
            {(p) => <textarea {...p} className="src-text" rows={16} spellCheck={false} value={draft} onChange={(e) => onDraft(e.target.value)} />}
          </Field>
          <Field label="Reason" required>
            {(p) => <input {...p} maxLength={2000} value={reason} onChange={(e) => onReason(e.target.value)} />}
          </Field>
          <p><Button variant="primary" size="lg" disabled={!!why} reason={why} onClick={onSubmit}>{busy ? "Preparing…" : "Prepare proposal"}</Button></p>
          {message && <p role="alert">{message}</p>}
        </div>
      )}
    </div>
  );
}

export function ProposeChange({ project, sourceId, digest, text, openCount }: { project: string; sourceId: string; digest: string; text: string; openCount: number }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(text);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const router = useRouter();
  const changed = draft !== text;
  useLeaveGuard(!busy && (changed || reason) ? "the proposed change" : null, "tab");
  async function submit() {
    if (!changed || !reason.trim() || busy) return;
    setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/knowledge-updates", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(proposeBody({ project, sourceId, digest, text: draft, reason })) });
      const result = await response.json();
      if (!response.ok) setMessage(result.error || "The proposal could not be prepared. Reload the source before retrying.");
      else router.push(`/review/updates?${new URLSearchParams({ project, proposalId: result.id })}`);
    } catch { setMessage("The result could not be confirmed. Check the Review page before preparing it again."); }
    finally { setBusy(false); }
  }
  return <ProposePanel open={open} onToggle={() => setOpen(!open)} draft={draft} onDraft={setDraft} reason={reason} onReason={setReason} changed={changed} busy={busy} message={message} onSubmit={submit} openCount={openCount} />;
}
