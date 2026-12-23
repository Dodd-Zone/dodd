"use client";

// A page that shows cached values from outside (pull request states, feeds) says how old they
// are and offers Refresh: the one thing on that page that fetches them again. `summary` is
// written by the server, so both renders agree. Styles: app/styles/components.css.

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { refreshWhenBack } from "@/components/page/use-refresh";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";

export function RefreshControl({ summary, url, body, label }: {
  summary: string;
  /** The POST that updates the cache. It answers { note?, error? }. */
  url: string;
  body?: Record<string, unknown>;
  /** The button's accessible name: what it refreshes. */
  label: string;
}) {
  const router = useRouter();
  const [sending, setSending] = useState(false);
  const [rendering, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const busy = sending || rendering;

  async function refresh() {
    setSending(true);
    setError(null);
    setNote(null);
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) });
      const answer = (await res.json().catch(() => ({}))) as { note?: string; error?: string };
      if (answer.error || !res.ok) setError(answer.error ?? `Refresh failed (HTTP ${res.status}).`);
      setNote(answer.note ?? null);
      await refreshWhenBack({ refresh: () => startTransition(() => router.refresh()) }, true);
    } catch {
      setError("Refresh failed: the dashboard did not answer.");
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="c-refresh">
      <span className="c-refresh-age" role="status">{busy ? "Refreshing…" : note ? `${summary} · ${note}` : summary}</span>
      <Button icon="refresh" onClick={refresh} disabled={busy} aria-busy={busy || undefined} aria-label={label}>
        Refresh
      </Button>
      {error ? (
        <p className="c-refresh-error" role="alert">
          <Icon name="error" size={13} /> {error}
        </p>
      ) : null}
    </div>
  );
}
