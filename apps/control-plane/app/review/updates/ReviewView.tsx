// The knowledge-update review, as one view for a single file and a related set
// (contract-review.md, frames 0095 and 0096): status word, the files with their
// outcome words, every file's diff, the receipt. The decision actions come in as
// children and the revision details as a slot, so this renders without the
// router (scripts/review-view.selftest.ts).
import React, { type ReactNode } from "react";
import { RelatedFileDiffs } from "./RelatedFileDiffs";
import { blockDiff, fileOutcomeWord, reviewState, type ReviewModel, type ReviewState } from "@/lib/review-state";

export function StatusChip({ state }: { state: ReviewState }) {
  return <span className="rv-chip" data-role={state.role} data-state={state.id}><span aria-hidden="true">{state.glyph}</span> {state.word}</span>;
}

/** The sentence under the status: what happened and what, if anything, can be done. */
export function stateMessage(m: ReviewModel, state: ReviewState): { role: "alert" | "status"; text: string } | null {
  switch (state.id) {
    case "blocked":
      return { role: "alert", text: "A file changed after this proposal. Nothing was written and nothing will be applied. Ask your agent for a new proposal." };
    case "changed-since-applied":
      return { role: "alert", text: "This was recorded as applied, but the files no longer match it: they were restored or edited since. It cannot be applied again." };
    case "interrupted":
      return m.kind === "related"
        ? { role: "status", text: "This transaction stays in Needs decision. Some files hold the approved text and some do not. Finish the remaining files by hand and reconcile. If reconciling says some outcomes still need a decision, prepare a restore proposal below." }
        : { role: "status", text: "An earlier apply was interrupted. Applying again checks the document state before completing or recording recovery." };
    case "reconciled":
      return { role: "status", text: "Every file holds the approved text. The application was interrupted, finished outside the dashboard and reconciled here." };
    default:
      return null;
  }
}

export function digestRows(m: ReviewModel): { label: string; value: string }[] {
  return [
    { label: m.kind === "related" ? "Reviewed revision set" : "Proposed", value: m.setDigest },
    { label: m.kind === "related" ? "Current revision set" : "Current", value: m.currentSetDigest },
    ...(m.kind === "related"
      ? m.files.flatMap((f) => [{ label: `${f.path}: base`, value: f.baseDigest }, { label: `${f.path}: proposed`, value: f.nextDigest }, { label: `${f.path}: current`, value: f.currentDigest }])
      : [{ label: "Before", value: m.files[0].baseDigest }]),
  ];
}

export function ReviewView({ model, details, renderPath, children }: { model: ReviewModel; details?: ReactNode; renderPath?: (path: string) => ReactNode; children?: ReactNode }) {
  const state = reviewState(model);
  const message = stateMessage(model, state);
  const n = model.files.length;
  const changed = model.files.filter((f) => f.currentDigest !== f.baseDigest).length;
  return <>
    <header className="rv-head">
      <p className="rv-key">{model.project} · {model.id.slice(0, 8)} · {model.createdAt}</p>
      <h2 className="rv-title">Review knowledge update</h2>
      <p className="rv-reason">{model.reason}</p>
      {model.origin && <p role="note" className="rv-note">Proposed by view {model.origin.slice("view:".length)}. Its code wrote this text; read it before applying.</p>}
      <p className="rv-facts">
        <StatusChip state={state} />
        <span>{n} affected file{n === 1 ? "" : "s"}</span>
        {!model.receipt && <span>{n - changed} of {n} base{n === 1 ? "" : "s"} current</span>}
      </p>
      {details}
      {model.sharedWith.length > 0 && <p role="note" className="rv-note">Shared with {model.sharedWith.join(", ")}: applying this changes {n === 1 ? "the source for all of them" : "at least one file that each of them reads"}.</p>}
      {message && <p role={message.role} className="rv-state-message">{message.text}</p>}
    </header>
    <ol className="rv-files" aria-label="Affected files">
      {model.files.map((f, i) => {
        const d = blockDiff(f);
        return <li key={f.path}><a href={`#file-${i + 1}`} aria-label={`${i + 1}: jump to the changes to ${f.path}`}>{i + 1}</a>{renderPath ? renderPath(f.path) : <span>{f.path}</span>}<span className="rv-counts">+{d.added} −{d.removed}</span><span>{fileOutcomeWord(f, model.receipt)}</span></li>;
      })}
    </ol>
    <RelatedFileDiffs files={model.files} receipt={model.receipt} />
    {model.receipt && <section className="rv-receipt" aria-label="Receipt">
      <h2>Receipt</h2>
      <p>{model.receipt.status === "intent" ? "No applied receipt: the application was interrupted." : model.receipt.status === "reconciled" ? "Reconciled: every file holds the approved text." : "Recorded as applied."}{model.receipt.appliedAt ? ` ${model.receipt.appliedAt}` : ""}</p>
    </section>}
    {children}
  </>;
}
