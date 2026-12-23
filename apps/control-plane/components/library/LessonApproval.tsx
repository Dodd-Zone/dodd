"use client";
// Approve one pending lesson change (the Lessons page, Pending tab). The digests are
// the ones the page showed: a lesson that changed since then gets a 409 and nothing is
// approved. The same checkbox-then-button flow as a project-context update.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { refreshWhenBack } from "@/components/page/use-refresh";
import { Button } from "@/components/ui/Button";

export function ApproveLesson({ id, kind, currentDigest, approvedDigest, disabled }: { id: string; kind: string; currentDigest: string | null; approvedDigest: string | null; disabled?: boolean }) {
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [message, setMessage] = useState("");
  const router = useRouter();
  async function approve() {
    if (!confirmed || busy || disabled || done) return;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(`/api/lessons/${encodeURIComponent(id)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "approve", expectedCurrentDigest: currentDigest, expectedApprovedDigest: approvedDigest, confirmed: true }),
      });
      const result = (await response.json().catch(() => ({}))) as { error?: string; alreadyApproved?: boolean };
      if (!response.ok) setMessage(result.error || `The change could not be approved (HTTP ${response.status}). Reload the page before retrying.`);
      else {
        setDone(true);
        setMessage(result.alreadyApproved ? "Already approved." : kind === "removal" ? "Removal approved: the lesson is no longer injected." : "Approved: sessions use this version from their next hook call.");
        void refreshWhenBack(router);
      }
    } catch {
      setMessage("The result could not be confirmed. Reload the page to see the lesson's state before retrying.");
    } finally {
      setBusy(false);
    }
  }
  const verb = kind === "removal" ? "remove" : "activate";
  // The action surface (frames 0099, 0129; rules D2, D4): the checkbox, then one sentence stating what the
  // button does and where (this machine only) directly above it, then the button.
  return (
    <div className="ll-approve">
      <label className="ll-approve-check">
        <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} disabled={disabled || busy || done} /> <span>I reviewed this change and want to {verb} it.</span>
      </label>
      <p className="ll-approve-scope">Applies on this machine.</p>
      <Button variant="primary" className="ll-approve-btn" disabled={!confirmed || disabled || busy || done} onClick={approve}>
        {busy ? "Approving…" : done ? "Approved" : kind === "removal" ? "Approve removal" : "Approve change"}
      </Button>
      {message && <p role="status" className="ll-approve-msg">{message}</p>}
    </div>
  );
}

/**
 * The first approval on this machine, and the recovery after the approval state was
 * damaged or lost: shows the set it approves (as committed at git HEAD, or the current
 * files without git) and posts exactly those digests. A person's checkbox and click.
 */
export function ApproveCurrentLessons({ set }: { set: { source: "head" | "files"; approve: { id: string; title: string; digest: string; uncommitted: boolean }[]; notInGit: string[]; tooLarge: string[]; invalid: string[] } }) {
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [message, setMessage] = useState("");
  const router = useRouter();
  async function approveAll() {
    if (!confirmed || busy || done) return;
    setBusy(true);
    setMessage("");
    try {
      const expected = Object.fromEntries(set.approve.map((l) => [l.id, l.digest]));
      const response = await fetch("/api/lessons", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "approve-current", expected, confirmed: true }) });
      const result = (await response.json().catch(() => ({}))) as { error?: string; counts?: string };
      if (!response.ok) setMessage(result.error || `Not approved (HTTP ${response.status}). Reload the page before retrying.`);
      else {
        setDone(true);
        setMessage("Approved: lessons are injected again from the next hook call.");
        void refreshWhenBack(router);
      }
    } catch {
      setMessage("The result could not be confirmed. Reload the page before retrying.");
    } finally {
      setBusy(false);
    }
  }
  const from = set.source === "head" ? "as committed in git HEAD" : "as their current files (this workspace is not in git)";
  return (
    <section aria-label="Approve current lessons">
      <h3>Approve current lessons</h3>
      <p>
        These {set.approve.length} lesson(s) will be approved {from}. Check the recent commits to the lessons first: this approves them all at once.
      </p>
      <ul>
        {set.approve.map((l) => (
          <li key={l.id}>
            <code>{l.id}</code>: {l.title}
            {l.uncommitted ? " (its uncommitted change then waits on this tab)" : ""} · <code>{l.digest.slice(0, 12)}</code>
          </li>
        ))}
      </ul>
      {set.notInGit.length ? <p>Not in git, so they stay pending (approve each below once committed or reviewed): {set.notInGit.join(", ")}</p> : null}
      {set.tooLarge.length ? <p>Over 64 KB, withheld until shortened: {set.tooLarge.join(", ")}</p> : null}
      {set.invalid.length ? <p>Not valid, so they stay pending: {set.invalid.join(", ")}</p> : null}
      <label>
        <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} disabled={busy || done} /> I reviewed this list and the recent lesson commits, and want these lessons injected.
      </label>
      <p>
        <button type="button" className="btn tiny" disabled={!confirmed || busy || done || !set.approve.length} onClick={approveAll}>
          {busy ? "Approving…" : done ? "Approved" : "Approve current lessons"}
        </button>
      </p>
      {message && <p role="status">{message}</p>}
    </section>
  );
}
