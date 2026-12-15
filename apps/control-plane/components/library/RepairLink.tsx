"use client";

// "Repair" on a broken wiki-link in Content health: rewrite the link in its
// document to point at the suggested item (after a confirm naming the file).

import { useState } from "react";
import { askConfirm } from "@/components/shell/AppDialog";

export function RepairLink({ sourceId, target, to, toTitle }: { sourceId: string; target: string; to: string; toTitle: string }) {
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  if (state === "done") return <span className="lh-repaired">repaired</span>;
  return (
    <button
      type="button"
      className="btn tiny secondary lh-repair"
      disabled={state === "busy"}
      data-state={state === "error" ? "error" : undefined}
      title={error ?? `Point [[${target}]] in ${sourceId} at ${to}`}
      onClick={async () => {
        if (!(await askConfirm(`It will point at "${toTitle}" (${to}). The file ${sourceId} is changed.`, { title: `Repair [[${target}]]?`, confirmLabel: "Repair the link" }))) return;
        setState("busy");
        try {
          const r = await fetch("/api/links/repair", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ sourceId, target, to }),
          });
          const data = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error((data as { error?: string }).error || `HTTP ${r.status}`);
          setState("done");
        } catch (e) {
          setError((e as Error).message);
          setState("error");
        }
      }}
    >
      {state === "busy" ? "Repairing…" : state === "error" ? "Failed, retry" : "Repair"}
    </button>
  );
}
