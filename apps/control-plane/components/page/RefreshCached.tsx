"use client";

// How old the values are that a page keeps from outside (pull request states, feeds), and the button that fetches them again: the one thing on
// that page that writes, and only a cache.

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Button, InlineAlert } from "@dodd/ui";
import { refreshWhenBack } from "@/components/page/use-refresh";
import { whyNot } from "./away";

export function RefreshCached({ what, url, body = {}, summary, after = "", className }: {
  /** What is fetched: "feed values". It names the button and the failure. */
  what: string;
  /** The POST that updates the cache. It answers { updated?, note?, error? }. */
  url: string;
  body?: Record<string, unknown>;
  /** How old they are, written by the server, so that both renders agree. */
  summary: string;
  /** What is true of the page after a failure: "What you see is from before." */
  after?: string;
  className?: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const place = useRef<HTMLDivElement>(null);
  const failed = (why: string) => [`Could not refresh the ${what}: ${why.replace(/^(The|Only) /, (word) => word.toLowerCase()).replace(/\.$/, "")}.`, after].filter(Boolean).join(" ");

  async function refresh() {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const answer = (await res.json().catch(() => ({}))) as { note?: string; error?: string; updated?: number };
      const why = answer.error ?? (res.ok ? null : `The dashboard answered with an error (${res.status}).`);
      // Where some of them did come, the answer already tells which did not, and the one of the feeds always says it whole.
      if (why) setError(answer.updated || why.startsWith("Could not refresh") ? why : failed(why));
      setNote(answer.note ?? null);
      // Busy until the page has read anew; while the dashboard is away the page stays as it is. A failure is said at once.
      const read = refreshWhenBack(router, true);
      if (!why) await read;
    } catch (err) {
      setError(failed(whyNot(err)));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={className} ref={place} tabIndex={-1}>
      <span role="status">{busy ? "Refreshing…" : note ? `${summary} · ${note}` : summary}</span>
      <Button variant="quiet" icon="refresh" aria-label={`Refresh ${what}`} busy={busy} busyLabel="Refreshing…" onClick={() => void refresh()}>Refresh</Button>
      {error && !busy ? <InlineAlert tone="error" text={error} onRetry={() => void refresh()} focusAfter={place} /> : null}
    </div>
  );
}
