"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { refreshWhenBack } from "@/components/page/use-refresh";
import { askConfirm } from "@/components/shell/AppDialog";
import { toast } from "@/components/shell/ToastHost";

/** Verify (last_verified = today) and, when proposed, apply an escalation. */
export function LessonActions({ id, escalateTo, escalateLabel }: { id: string; escalateTo?: number; escalateLabel?: string }) {
  const router = useRouter();
  const [state, setState] = useState<"idle" | "busy" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const verified = useRef<HTMLButtonElement>(null);
  async function post(body: Record<string, unknown>, confirmText?: string) {
    if (state === "busy") return;
    if (confirmText && !(await askConfirm(confirmText, { title: escalateLabel ?? "Change this lesson?", confirmLabel: escalateLabel ?? "Apply" }))) return;
    setState("busy");
    setError(null);
    try {
      const r = await fetch(`/api/lessons/${encodeURIComponent(id)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const data = (await r.json().catch(() => ({}))) as { error?: string; approved?: boolean };
      if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
      setState("idle");
      // Escalate goes away now that it is applied; Verified stays.
      if (confirmText) verified.current?.focus();
      // The page shows neither: the date can be today's already, and a change that waits looks like one that was refused.
      if (!confirmText) toast("Verified today");
      else if (data.approved === false) toast(`The change to ${escalateLabel} is saved. It now waits for your approval.`);
      void refreshWhenBack(router);
    } catch (e) {
      setError(e instanceof TypeError ? "The dashboard did not answer. Check the connection, then try again." : (e as Error).message);
      setState("error");
    }
  }
  return (
    <span className="ll-actions">
      <button ref={verified} type="button" className="btn tiny secondary" aria-disabled={state === "busy" || undefined} title="Set last_verified to today" onClick={() => post({ action: "verify" })}>
        Verified
      </button>
      {escalateTo ? (
        <button
          type="button"
          className="btn tiny"
          aria-disabled={state === "busy" || undefined}
          onClick={() =>
            post({ action: "escalate", rung: escalateTo }, `Escalate ${id} to ${escalateLabel}?\n\n${escalateTo === 5 ? "Matching tool calls will need your confirmation." : "It will be in every session's start set."} The lesson file is changed.`)
          }
        >
          Escalate: {escalateLabel}
        </button>
      ) : null}
      {error ? <span role="alert" className="ll-error">{error}</span> : null}
    </span>
  );
}
