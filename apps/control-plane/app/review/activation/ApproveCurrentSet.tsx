"use client";

// "Approve current set": the first approval on a machine, and the recovery after damage (docs/activation.md).
// Every group it would approve is listed with its key, kind, member count and digest; a check's commands
// are shown in full. The request carries `expected`, so a set that moved meanwhile answers `stale`.

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { KIND_WORD, errorMessage, groupName, shortDigest } from "@/lib/activation-view";
import type { CurrentSet } from "@/lib/data/activation";

export function ApproveCurrentSet({ set, damaged }: { set: CurrentSet; damaged: boolean }) {
  const router = useRouter();
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [message, setMessage] = useState("");
  const expected = Object.fromEntries(set.approve.map((a) => [a.group, a.digest]));
  const reason = busy ? "Approving: wait for the result." : !confirmed ? "Tick the box to confirm you reviewed the set." : null;
  async function approve() {
    if (reason || done) return;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/activation", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "approve-current", expected, confirmed: true, replaceDamaged: damaged }) });
      const result = (await response.json().catch(() => ({}))) as { error?: string; code?: string };
      if (!response.ok) {
        setMessage(errorMessage(result.code, result.error ?? ""));
        if (result.code === "stale") router.refresh();
      } else {
        setDone(true);
        router.push("/review/activation?approved=set");
      }
    } catch {
      setMessage(errorMessage(undefined, ""));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="ac-current" aria-label="Approve current set">
      <h2>Approve current set</h2>
      <p>
        {set.source === "head" ? "Skills are approved as committed at HEAD: an uncommitted edit waits for its own approval." : "This workspace has no Git history, so the current files are approved."}
        {" "}App code is never part of this set: it gets its own review.
      </p>
      {set.approve.length ? (
        <ul className="ac-set">
          {set.approve.map((a) => (
            <li key={a.group}>
              <span className="ac-kind">{KIND_WORD[a.kind]}</span> <b>{groupName(a.group)}</b>
              <span className="ac-set-meta">{a.kind === "check" ? `${a.commands?.length ?? 0} command${a.commands?.length === 1 ? "" : "s"}` : `${a.count} file${a.count === 1 ? "" : "s"}`} · {a.bytes} bytes · sha256 <code>{shortDigest(a.digest)}</code>{a.uncommitted ? " · working copy differs from HEAD" : ""}</span>
              {a.commands?.length ? <ol className="ac-set-commands">{a.commands.map((c, i) => <li key={`${c.label}-${i}`}><b>{c.label}</b><code>{c.command}</code></li>)}</ol> : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="ac-none">Nothing to approve yet. The click writes an empty approval state, so later changes wait here for review.</p>
      )}
      {set.waiting.length ? (
        <>
          <h3>Waits for its own review</h3>
          <ul className="ac-set">{set.waiting.map((w) => <li key={w.group}><b>{w.group}</b> <span className="ac-set-meta">{w.reason}</span></li>)}</ul>
        </>
      ) : null}
      <label className="rv-confirm">
        <input type="checkbox" checked={confirmed} disabled={busy || done} onChange={(e) => setConfirmed(e.target.checked)} />
        I reviewed this set{damaged ? " and want to replace the damaged approval state (it is kept beside the new one)" : ""}.
      </label>
      <Button variant="primary" size="lg" disabled={!!reason || done} reason={reason} onClick={approve}>{busy ? "Approving…" : done ? "Approved" : "Approve current set"}</Button>
      <p>Approval applies on this machine.</p>
      {message ? <p role="status" className="ac-message">{message}</p> : null}
    </section>
  );
}
