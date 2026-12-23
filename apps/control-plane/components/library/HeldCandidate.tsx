"use client";

// One held-back lesson candidate on the Lessons page: collected with its evidence, not yet
// offered for a decision because the weekly budget is used up. "Admit now" offers it over the
// budget (POST /api/lessons/candidates, action "admit"); it then waits in the candidate list.

import { useState } from "react";
import { useRouter } from "next/navigation";
import { refreshWhenBack } from "@/components/page/use-refresh";
import { SourcePath, type SourcePathProps } from "@/components/library/SourcePath";

export interface HeldCandidateProps {
  cid: string;
  title: string;
  summary: string;
  source: SourcePathProps;
  sourceKind: string;
  /** Distinct sessions (or sources) this claim was seen in. */
  seen: number;
  /** It was reopened by new evidence after it expired. */
  reopened?: boolean;
  /** Its own words say why it matters. */
  why?: string;
}

export function HeldCandidate({ cid, title, summary, source, sourceKind, seen, reopened, why }: HeldCandidateProps) {
  const router = useRouter();
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");
  const [message, setMessage] = useState<string | null>(null);

  async function admit() {
    setState("busy");
    setMessage(null);
    try {
      const r = await fetch("/api/lessons/candidates", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ cid, action: "admit" }) });
      const data = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
      setState("done");
      void refreshWhenBack(router);
    } catch (e) {
      setState("error");
      setMessage((e as Error).message);
    }
  }

  return (
    <div className="ll-card ll-held" data-state={state === "done" ? "done" : undefined}>
      <div className="ll-card-head">
        <span className="s-chip">{sourceKind}</span>
        <SourcePath {...source} />
        {seen > 1 ? <span className="s-chip">seen in {seen} sessions</span> : null}
        {reopened ? <span className="s-chip">reopened</span> : null}
      </div>
      <div className="ll-held-title">{title}</div>
      <div className="ll-why ll-held-summary">{summary}</div>
      {why ? <div className="ll-why ll-held-summary">{why}</div> : null}
      <div className="ll-actions">
        <button type="button" className="btn tiny secondary" disabled={state === "busy" || state === "done"} onClick={admit}>
          {state === "busy" ? "Admitting…" : "Admit now"}
        </button>
        {message ? <span className="ll-error">{message}</span> : null}
      </div>
    </div>
  );
}
