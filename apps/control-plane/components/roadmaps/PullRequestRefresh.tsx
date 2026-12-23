"use client";

// How old the shown pull request states are, and the button that asks GitHub again (POST /api/roadmaps/pr-status): the one thing on
// the page that writes, and only a cache.

import { useRef, useState } from "react";
import { Button, InlineAlert } from "@dodd/ui";

export function PullRequestRefresh({ slug, summary, onDone }: { slug: string; summary: string; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const button = useRef<HTMLDivElement>(null);

  async function refresh() {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const res = await fetch("/api/roadmaps/pr-status", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ slug, force: true }) });
      const answer = (await res.json().catch(() => ({}))) as { note?: string; error?: string };
      if (answer.error || !res.ok) setError(answer.error ?? `The dashboard answered with an error (${res.status}).`);
      setNote(answer.note ?? null);
      onDone();
    } catch {
      setError("The dashboard could not be reached.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rp-refresh" ref={button} tabIndex={-1}>
      <span role="status">{busy ? "Refreshing…" : note ? `${summary} · ${note}` : summary}</span>
      <Button variant="quiet" icon="refresh" aria-label="Refresh pull request states" busy={busy} busyLabel="Refreshing…" onClick={() => void refresh()}>Refresh</Button>
      {error ? <InlineAlert tone="error" text={error} onRetry={() => void refresh()} retrying={busy} focusAfter={button} /> : null}
    </div>
  );
}
