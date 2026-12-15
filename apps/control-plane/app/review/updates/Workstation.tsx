"use client";

// The technical workstation of a knowledge-update review (frame 0100, decision DD-001): the same proposal and the
// same approval as the document review, laid out for checking a set file by file. A navigator of the affected
// files with each one's outcome word and base, one file's diff at a time (unified or side by side), the full
// digests on request, and the decision below. It adds nothing to what can be approved: the digest the decision
// posts is the document review's. Layout and toggles are local state; the address only says which view is open
// (?mode=workstation), so a link from the document review lands here and Back lands there.

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { LineDiff } from "@/components/ui/LineDiff";
import { Button } from "@/components/ui/Button";
import { NO_ROWS_NOTE, blockDiff, fileOutcomeWord, hasNoRows, reviewState, type ReviewModel } from "@/lib/review-state";
import { splitRows } from "@/lib/split-diff";
import { StatusChip } from "./ReviewView";

type Layout = "unified" | "split";

/** True at 760px and below, where a split diff has no room: the phone always reads unified (rule D4, lines wrap). */
function usePhone() {
  const [phone, setPhone] = useState(false);
  useEffect(() => {
    const q = window.matchMedia("(max-width: 760px)");
    const on = () => setPhone(q.matches);
    on();
    q.addEventListener("change", on);
    return () => q.removeEventListener("change", on);
  }, []);
  return phone;
}

const short = (digest: string) => `${digest.slice(0, 4)}…${digest.slice(-4)}`;

function SplitDiff({ path, model, index }: { path: string; model: ReviewModel; index: number }) {
  const d = blockDiff(model.files[index]);
  const rows = splitRows(d.rows);
  return (
    <section className="c-diff ws-split" aria-label={`Side by side changes to ${path}`}>
      <header className="c-diff-head">
        <span className="c-diff-path">{path}</span>
        <span className="c-diff-counts">
          <span className="c-diff-add">+{d.added}</span> <span className="c-diff-del">−{d.removed}</span>
        </span>
      </header>
      <div className="c-diff-body" tabIndex={0} role="region" aria-label={`Lines of ${path}, side by side`}>
        <table className="c-diff-table ws-split-table">
          <caption className="sr-only">Removed lines on the left, added lines on the right</caption>
          <colgroup>
            <col className="ws-col-no" />
            <col />
            <col className="ws-col-no" />
            <col />
          </colgroup>
          <thead>
            <tr>
              <th colSpan={2} scope="colgroup">Before</th>
              <th colSpan={2} scope="colgroup">After</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                {[r.left, r.right].map((cell, side) => (
                  <SplitCell key={side} cell={cell} side={side === 0 ? "old" : "new"} />
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function SplitCell({ cell, side }: { cell: { kind: "context" | "add" | "del"; oldNo: number | null; newNo: number | null; text: string } | null; side: "old" | "new" }) {
  if (!cell) return <><td className="c-diff-no" /><td className="c-diff-text ws-empty" data-kind="empty" /></>;
  const no = side === "old" ? cell.oldNo : cell.newNo;
  return (
    <>
      <td className="c-diff-no">{no ?? ""}</td>
      <td className="c-diff-text" data-kind={cell.kind}>
        {cell.kind === "context" ? null : <span className="sr-only">{cell.kind === "add" ? "added" : "removed"}: </span>}
        {cell.text}
      </td>
    </>
  );
}

export function Workstation({
  model,
  documentHref,
  digests,
  message,
  children,
}: {
  model: ReviewModel;
  /** The document review of this same proposal. */
  documentHref: string;
  digests: { label: string; value: string }[];
  /** What the state means for the owner (blocked, interrupted ...), already worded by the document review. */
  message?: ReactNode;
  /** The decision: the same actions as the document review. */
  children: ReactNode;
}) {
  const [selected, setSelected] = useState(0);
  const [layout, setLayout] = useState<Layout>("unified");
  const [showDigests, setShowDigests] = useState(false);
  const phone = usePhone();
  const state = reviewState(model);
  const file = model.files[selected];
  const current = model.files.filter((f) => f.currentDigest === f.baseDigest).length;
  const split = layout === "split" && !phone;
  return (
    <div className="ws" data-layout={split ? "split" : "unified"}>
      <header className="ws-bar">
        <div className="ws-bar-main">
          <Link className="ws-return" href={documentHref}>
            Return to document review
          </Link>
          <p className="ws-key">
            {model.project} · {model.id.slice(0, 8)}
          </p>
          <h2 className="ws-title">Technical workstation</h2>
          <p className="ws-reason">{model.reason}</p>
        </div>
        <div className="ws-tools">
          <div className="ws-toggle" role="group" aria-label="Diff layout">
            <button type="button" aria-pressed={!split} onClick={() => setLayout("unified")}>
              Unified
            </button>
            <button type="button" aria-pressed={split} onClick={() => setLayout("split")} disabled={phone} title={phone ? "Side by side needs a wider screen" : undefined}>
              Split
            </button>
          </div>
          <Button variant="secondary" aria-expanded={showDigests} aria-controls="ws-digests" onClick={() => setShowDigests((v) => !v)}>
            Full digests
          </Button>
        </div>
      </header>

      {message}

      <div className="ws-body">
        <aside className="ws-side" aria-label="Affected files and state">
          <nav aria-label="Affected files">
            <p className="ws-side-head">
              Affected files ({model.files.length})
            </p>
            <ol className="ws-files">
              {model.files.map((f, i) => {
                const d = blockDiff(f);
                return (
                  <li key={f.path}>
                    <button type="button" className="ws-file" aria-current={i === selected ? "true" : undefined} onClick={() => setSelected(i)}>
                      <span className="ws-file-path">
                        {i + 1}. {f.path}
                      </span>
                      <span className="rv-counts">
                        +{d.added} −{d.removed}
                      </span>
                      <span className="ws-file-sub">
                        {fileOutcomeWord(f, model.receipt)} · <code>{short(f.baseDigest)}</code>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </nav>
          <dl className="ws-facts">
            <div>
              <dt>State</dt>
              <dd>
                <StatusChip state={state} />
              </dd>
            </div>
            <div>
              <dt>Bases</dt>
              <dd>
                {current} of {model.files.length} current
              </dd>
            </div>
            <div>
              <dt>Set</dt>
              <dd>
                <code>{short(model.setDigest)}</code>
              </dd>
            </div>
          </dl>
        </aside>

        <section className="ws-main" aria-label={`File ${selected + 1} of ${model.files.length}`}>
          {split ? <SplitDiff path={file.path} model={model} index={selected} /> : <LineDiff path={file.path} diff={blockDiff(file)} label={`Diff of ${file.path}`} />}
          {hasNoRows(file) ? <p role="note">{NO_ROWS_NOTE}</p> : null}
          {file.diff.truncated ? <p role="alert">This file&apos;s change is too large to show in full, so the set cannot be approved here.</p> : null}
          {showDigests ? (
            <dl id="ws-digests" className="rv-digests ws-digests">
              {digests.map((d) => (
                <div key={d.label}>
                  <dt>{d.label}</dt>
                  <dd>
                    <code>{d.value}</code>
                  </dd>
                </div>
              ))}
            </dl>
          ) : null}
        </section>
      </div>

      <footer className="ws-foot" aria-label="Decision">
        {children}
      </footer>
    </div>
  );
}
