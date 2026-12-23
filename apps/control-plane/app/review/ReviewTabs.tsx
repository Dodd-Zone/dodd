// The Review destination's tabs (frames 0160, 0163, 0166; phone 0165): Needs decision, Activation and
// History are addresses of their own, each with its count.
// Changing one replaces the history entry, as on every page with tabs, so Back leaves the page.
// Server-safe: /review and /review/activation both draw it.
import React from "react";
import Link from "next/link";
import { TabStrip } from "@/components/ui/TabStrip";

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
    <TabStrip label="Review lists" className="dodd-tabs pf-tabs" current={current}>
      {tabs.map((t) => (
        <Link key={t.id} replace href={t.href} aria-current={t.id === current ? "page" : undefined}>
          <span>{t.label}</span>
          {(() => {
            const c = counts[t.id];
            if (c == null) return null;
            return typeof c === "number" ? <span data-part="count" data-tone={t.id === "needs" && c > 0 ? "warn" : undefined}>{c}</span> : <span data-part="count" data-tone="warn"><span className="sr-only">· </span>{BADGE_WORD[c]}</span>;
          })()}
        </Link>
      ))}
    </TabStrip>
  );
}
