"use client";

// How old the shown pull request states are, and the button that asks GitHub again (POST /api/roadmaps/pr-status): the one thing on
// the page that writes, and only a cache.

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Button, InlineAlert } from "@dodd/ui";
import { notAnswering } from "@/components/page/away";
import { refreshWhenBack } from "@/components/page/use-refresh";

/** What failed, why, and that the states on the page are the ones from before. */
const failed = (why: string) => `Could not refresh the pull request states: ${why.replace(/^The /, "the ").replace(/\.$/, "")}. What you see is from before.`;

export function PullRequestRefresh({ slug, summary }: { slug: string; summary: string }) {
  const router = useRouter();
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
      const answer = (await res.json().catch(() => ({}))) as { note?: string; error?: string; updated?: number };
      const why = answer.error ?? (res.ok ? null : `The dashboard answered with an error (${res.status}).`);
      // Where some states did come, what gh says already tells which did not.
      if (why) setError(answer.updated ? why : failed(why));
      setNote(answer.note ?? null);
      // Busy until the page has read anew; while the dashboard is away the page stays as it is.
      await refreshWhenBack(router, true);
    } catch {
      setError(failed(notAnswering()));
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
