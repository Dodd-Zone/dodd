// The Review page on the shared page frame (frames 0160 for the layout with rows from 0165, 0163 for
// History; phone 0165 and 0130). The owner-question inspector and the Later queue need an engine that
// is not built yet (Q87): Later is a placeholder tab. The page reads the index (page.tsx); this draws
// it, and imports nothing from the data layer, so scripts/review-index.selftest.ts renders it with a
// synthetic index.
//   heading       title and context line, drawn in the shell's top bar
//   tabs          Needs decision / Activation / History (addresses of their own, with counts), Later (placeholder)
//   kind filter   ?kind=: one chip per kind that has items, with its count
//   partial note  what could not be read, so an empty list is never read as "nothing waiting"
//   register      the chosen list; in History a row opens its receipt in the inspector (?item=)
import React from "react";
import Link from "next/link";
import { PageHeading, RegisterLayout } from "@/components/ui/PageFrame";
import { PartialBlock } from "@/components/ui/StateBlocks";
import { FILTER_OF, HISTORY_LIMIT, activationTab, filterCounts, type ReviewFilter, type ReviewIndex, type ReviewItem } from "@/lib/review-index";
import { joinMessages } from "@/lib/page-format";
import { ReviewList } from "./ReviewList";
import { ReviewTabs } from "./ReviewTabs";
import { ReceiptInspector } from "./ReceiptInspector";

export type ReviewTab = "needs" | "history";

const FILTER_LABEL: Record<ReviewFilter, string> = { notice: "Notice", update: "Knowledge update", lesson: "Lesson", activation: "Activation", inbound: "Inbound" };

function KindFilter({ items, kind, base }: { items: ReviewItem[]; kind: ReviewFilter | null; base: Record<string, string> }) {
  const counts = filterCounts(items);
  if (counts.length < 2 && !kind) return null;
  const href = (k: ReviewFilter | null) => {
    const q = new URLSearchParams({ ...base, ...(k ? { kind: k } : {}) }).toString();
    return q ? `/review?${q}` : "/review";
  };
  return (
    <nav aria-label="Filter by kind" className="rv-filter">
      <Link href={href(null)} className="rv-filter-chip" aria-current={!kind ? "true" : undefined}>All <span>{items.length}</span></Link>
      {counts.map((c) => (
        <Link key={c.kind} href={href(c.kind)} className="rv-filter-chip" aria-current={kind === c.kind ? "true" : undefined}>{FILTER_LABEL[c.kind]} <span>{c.count}</span></Link>
      ))}
    </nav>
  );
}

export function ReviewScreen({ tab, index, kind = null, item = null, activation = null, now }: {
  tab: ReviewTab;
  index: Pick<ReviewIndex, "needs" | "history" | "unchecked">;
  /** ?kind=: show only this kind. */
  kind?: ReviewFilter | null;
  /** ?item=: the History row whose receipt is open. */
  item?: string | null;
  /** How many skills, checks and apps wait (the Activation tab's count); null when not read. */
  activation?: number | null;
  now?: Date;
}) {
  const incomplete = index.unchecked.length > 0;
  const all = tab === "needs" ? index.needs : index.history;
  const shown = kind ? all.filter((i) => FILTER_OF[i.kind] === kind) : all;
  const base: Record<string, string> = tab === "history" ? { tab: "history" } : {};
  const activationCount = activationTab(index.needs, activation ?? index.needs.filter((i) => i.kind === "activation").length);
  const open = tab === "history" && item ? index.history.find((i) => i.key === item) ?? null : null;
  const sub = tab === "needs"
    ? `${index.needs.length} need${index.needs.length === 1 ? "s" : ""} a decision${incomplete ? " · read in part" : ""}`
    : `History · latest ${HISTORY_LIMIT} · read-only`;
  return (
    <section aria-label="Review" className="jv-page rv-index rv-screen">
      <PageHeading title="Review" sub={sub} />
      <ReviewTabs current={tab} counts={{ needs: index.needs.length, activation: activationCount, history: index.history.length }} />
      <KindFilter items={all} kind={kind} base={base} />
      {incomplete && (
        <PartialBlock className="rv-partial" title={`These could not be read in full: ${joinMessages(index.unchecked)}.`}>
          The lists may be incomplete.
        </PartialBlock>
      )}
      {tab === "needs" ? (
        <RegisterLayout
          label="Needs decision register"
          list={
            <ReviewList
              label="Needs decision"
              items={shown}
              now={now}
              empty={kind ? "Nothing of this kind is waiting." : incomplete ? "Nothing found in what could be read." : "Nothing is waiting for a decision."}
              emptyNote={kind ? "Choose All to see every kind." : incomplete ? "What could not be read is named above." : "Knowledge updates, lessons and decision requests that need you appear here."}
            />
          }
        />
      ) : (
        <RegisterLayout
          label="History register"
          list={
            <ReviewList
              label="History"
              items={shown}
              now={now}
              statusHead="Outcome"
              selected={open?.key ?? null}
              hrefOf={(i) => `/review?${new URLSearchParams({ ...base, ...(kind ? { kind } : {}), item: i.key })}`}
              empty={kind ? "Nothing of this kind was decided yet." : "No decided updates yet."}
              emptyNote={kind ? "Choose All to see every kind." : "Applied updates and their receipts appear here."}
            />
          }
          inspector={open ? <ReceiptInspector item={open} kindLabel={FILTER_LABEL[FILTER_OF[open.kind]]} open key={open.key} /> : undefined}
        />
      )}
    </section>
  );
}
