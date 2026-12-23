"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { refreshWhenBack } from "@/components/page/use-refresh";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";

/** The words beside the primary action (frames 0095, 0096): what it does, in one sentence. */
export const effectSentence = (files: number) =>
  `Writes ${files === 1 ? "this file" : `these ${files} files`} once after ${files === 1 ? "its base is" : "every base is"} checked again, and records a receipt.`;

/** What the page says once the API accepted the apply. `alreadyApplied` is a stale second tab: nothing was written again. */
export function applyMessage(result: { recovered?: boolean; alreadyApplied?: boolean }): string {
  if (result.alreadyApplied) return "This update was already applied, in another tab or window. Nothing was written again.";
  if (result.recovered) return "Interrupted update recovered and recorded.";
  return "Update applied. The original document is preserved in proposal history.";
}

/** The decision panel without the router: the tick box, the one primary action and, when it is disabled, why. */
export function ApplyPanel({ confirmed, onConfirm, onApply, blocked, busy, done, message, files }: {
  confirmed: boolean; onConfirm: (value: boolean) => void; onApply: () => void;
  /** Why Apply cannot be used at all (lib/review-state.ts applyBlock), or null. */
  blocked: string | null; busy: boolean; done: boolean; message: string; files: number;
}) {
  const reason = blocked ?? (busy ? "Applying: wait for the result." : !confirmed ? "Tick the box to confirm you reviewed this change." : null);
  return <div>
    <p>{effectSentence(files)}</p>
    <label className="rv-confirm"><input type="checkbox" checked={confirmed} onChange={(event) => onConfirm(event.target.checked)} disabled={!!blocked || busy || done} /> I reviewed this change and want to apply it.</label>
    <p><Button variant="primary" size="lg" disabled={!!reason || busy || done} reason={reason} onClick={onApply}>{busy ? "Applying…" : done ? "Applied" : "Apply reviewed update"}</Button></p>
    {message && <p role="status">{message}</p>}
  </div>;
}

export function ApplyUpdate({ project, proposalId, digest, blocked, files }: { project: string; proposalId: string; digest: string; blocked: string | null; files: number }) {
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [message, setMessage] = useState("");
  const router = useRouter();
  async function apply() {
    if (!confirmed || busy || blocked || done) return;
    setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/knowledge-updates", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "apply", project, proposalId, reviewedDigest: digest, confirmed: true }) });
      const result = await response.json();
      if (!response.ok) setMessage(result.error || "The update could not be applied. Review its state before retrying.");
      else { setDone(true); setMessage(applyMessage(result)); void refreshWhenBack(router); }
    } catch { setMessage("The result could not be confirmed. Reload the proposal to inspect its state before retrying."); }
    finally { setBusy(false); }
  }
  return <ApplyPanel confirmed={confirmed} onConfirm={setConfirmed} onApply={apply} blocked={blocked} busy={busy} done={done} message={message} files={files} />;
}

/** One restore proposal form: the reason, the action and what it does and does not change. */
function RestoreForm({ action, label, note, project, proposalId, digest, failure, unconfirmed }: {
  action: "restore" | "propose-related-restore"; label: string; note: string; project: string; proposalId: string; digest: string; failure: string; unconfirmed: string;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const router = useRouter();
  async function propose() {
    if (!reason.trim() || busy) return;
    setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/knowledge-updates", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, project, proposalId, expectedDigest: digest, reason }) });
      const result = await response.json();
      if (!response.ok) setMessage(result.error || failure);
      else router.push(`/review/updates?${new URLSearchParams({ project, proposalId: result.id })}`);
    } catch { setMessage(unconfirmed); }
    finally { setBusy(false); }
  }
  return <div>
    <Field label="Reason for restoring">{(p) => <input {...p} value={reason} onChange={(event) => setReason(event.target.value)} maxLength={2000} />}</Field>
    <p><Button disabled={!reason.trim() || busy} reason="Say why you are restoring." onClick={propose}>{busy ? "Preparing…" : label}</Button></p>
    <p>{note}</p>{message && <p role="status">{message}</p>}
  </div>;
}

export function RestoreUpdate(props: { project: string; proposalId: string; digest: string }) {
  return <RestoreForm {...props} action="restore" label="Prepare restore proposal" failure="Restore proposal could not be created." unconfirmed="The restore proposal result could not be confirmed."
    note="The source stays unchanged until the new restore proposal is reviewed and applied." />;
}

export function RelatedRestoreUpdate(props: { project: string; proposalId: string; digest: string }) {
  return <RestoreForm {...props} action="propose-related-restore" label="Prepare related restore proposal" failure="Related restore proposal could not be created." unconfirmed="The related restore proposal result could not be confirmed."
    note="The restore covers the files that differ from their originals. They stay unchanged until the new proposal is reviewed and applied." />;
}

/** The reconcile action without the router. It is the first action of an interrupted set, so it is the large size. */
export function ReconcilePanel({ busy, message, onReconcile }: { busy: boolean; message: string; onReconcile: () => void }) {
  return <div><p><Button variant="primary" size="lg" disabled={busy} reason={busy ? "Reconciling: wait for the result." : null} onClick={onReconcile}>{busy ? "Reconciling…" : "Reconcile file outcomes"}</Button></p>{message && <p role="status">{message}</p>}</div>;
}

export function ReconcileUpdate({ project, proposalId }: { project: string; proposalId: string }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const router = useRouter();
  async function reconcile() {
    if (busy) return;
    setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/knowledge-updates", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "reconcile", project, proposalId }) });
      const result = await response.json();
      if (!response.ok) setMessage(result.error || "The interrupted update could not be reconciled.");
      else { setMessage(result.status === "reconciled" ? "All file outcomes reconciled." : result.status === "returned_to_review" ? "Every file is back at its original. The set returned to Review." : "Some outcomes still need a decision."); void refreshWhenBack(router); }
    } catch { setMessage("The reconciliation result could not be confirmed. Reload the proposal to inspect its state."); }
    finally { setBusy(false); }
  }
  return <ReconcilePanel busy={busy} message={message} onReconcile={reconcile} />;
}
