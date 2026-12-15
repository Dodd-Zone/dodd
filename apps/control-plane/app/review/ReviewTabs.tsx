// The Review destination's tabs (frames 0160, 0163, 0166; phone 0165): Needs decision, Activation and
// History are addresses of their own, each with its count; "Later · v0.53" is a placeholder for the
// Later queue, which needs an engine that is not built yet (Q87), so it is not a link.
// Server-safe: /review and /review/activation both draw it.
import React from "react";
import Link from "next/link";

export type ReviewTabId = "needs" | "activation" | "history";

/** A tab's badge: a count, or for Activation while it is paused, the step it waits for (lib/review-index.ts activationTab). */
const BADGE_WORD = { setup: "Setup", paused: "Paused" } as const;

export function ReviewTabs({ current, counts }: { current: ReviewTabId; counts: { needs?: number | null; activation?: number | "setup" | "paused" | null; history?: number | null } }) {
  const tabs: { id: ReviewTabId; label: string; href: string }[] = [
    { id: "needs", label: "Needs decision", href: "/review" },
    { id: "activation", label: "Activation", href: "/review/activation" },
    { id: "history", label: "History", href: "/review?tab=history" },
  ];
  return (
    <nav aria-label="Review lists" className="pf-tabs c-tablist rv-tabs">
      {tabs.map((t) => (
        <Link key={t.id} href={t.href} className="c-tab" aria-current={t.id === current ? "page" : undefined}>
          <span>{t.label}</span>
          {(() => {
            const c = counts[t.id];
            if (c == null) return null;
            return typeof c === "number" ? <span className="c-tab-badge">{c}</span> : <span className="c-tab-badge" data-tone="warn"><span className="sr-only">· </span>{BADGE_WORD[c]}</span>;
          })()}
        </Link>
      ))}
      <span className="c-tab rv-tab-later" title="The Later queue arrives with the decision engine.">
        <span>Later</span> <span className="c-tab-badge">planned</span>
      </span>
    </nav>
  );
}
