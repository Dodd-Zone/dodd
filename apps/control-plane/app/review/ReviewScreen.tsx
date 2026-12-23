// Review's History (/review?tab=history) as it was before the page's rebuild (frame 0163; phone 0130): what was decided, read-only. The
// waiting items are components/review/ReviewQueue.tsx. The page reads the index (page.tsx); this draws it, and imports nothing from the data
// layer, so scripts/review-index.selftest.ts renders it with a synthetic index.
//   kind filter   ?kind=: one chip per kind that has items, with its count
//   partial note  what could not be read, so an empty list is never read as "nothing decided"
//   register      the list; a row opens its receipt in the inspector (?item=)
import React from "react";
import Link from "next/link";
import { PageHeading, RegisterLayout } from "@/components/ui/PageFrame";
import { PartialBlock } from "@/components/ui/StateBlocks";
import { FILTER_OF, HISTORY_LIMIT, filterCounts, type ReviewFilter, type ReviewIndex, type ReviewItem } from "@/lib/review-index";
import { joinMessages } from "@/lib/page-format";
import { ReviewList } from "./ReviewList";
import { ReceiptInspector } from "./ReceiptInspector";

const FILTER_LABEL: Record<ReviewFilter, string> = { notice: "Notice", update: "Knowledge update", lesson: "Lesson", activation: "Activation", inbound: "Inbound" };
const hrefOf = (more: Record<string, string>) => `/review?${new URLSearchParams({ tab: "history", ...more })}`;

function KindFilter({ items, kind }: { items: ReviewItem[]; kind: ReviewFilter | null }) {
  const counts = filterCounts(items);
  if (counts.length < 2 && !kind) return null;
  return (
    <nav aria-label="Filter by kind" className="rv-filter">
      <Link href={hrefOf({})} className="rv-filter-chip" aria-current={!kind ? "true" : undefined}>All <span>{items.length}</span></Link>
      {counts.map((c) => (
        <Link key={c.kind} href={hrefOf({ kind: c.kind })} className="rv-filter-chip" aria-current={kind === c.kind ? "true" : undefined}>{FILTER_LABEL[c.kind]} <span>{c.count}</span></Link>
      ))}
    </nav>
  );
}

export function ReviewScreen({ index, kind = null, item = null, now, timeZone }: {
  index: Pick<ReviewIndex, "history" | "unchecked">;
  /** ?kind=: show only this kind. */
  kind?: ReviewFilter | null;
  /** ?item=: the row whose receipt is open. */
  item?: string | null;
  now?: Date;
  /** The workspace's, for the days and times. */
  timeZone?: string;
}) {
  const all = index.history;
  const shown = kind ? all.filter((i) => FILTER_OF[i.kind] === kind) : all;
  const open = item ? all.find((i) => i.key === item) ?? null : null;
  return (
    <section aria-label="Review" className="jv-page rv-index rv-screen">
      <PageHeading title="Review" sub={`History · latest ${HISTORY_LIMIT} · read-only`} />
      <KindFilter items={all} kind={kind} />
      {index.unchecked.length > 0 && (
        <PartialBlock className="rv-partial" title={`These could not be read in full: ${joinMessages(index.unchecked)}.`}>
          The lists may be incomplete.
        </PartialBlock>
      )}
      <RegisterLayout
        label="History register"
        list={
          <ReviewList
            label="History"
            items={shown}
            now={now}
            timeZone={timeZone}
            statusHead="Outcome"
            selected={open?.key ?? null}
            hrefOf={(i) => hrefOf({ ...(kind ? { kind } : {}), item: i.key })}
            empty={kind ? "Nothing of this kind was decided yet." : "No decided updates yet."}
            emptyNote={kind ? "Choose All to see every kind." : "Applied updates and their receipts appear here."}
          />
        }
        inspector={open ? <ReceiptInspector item={open} timeZone={timeZone} kindLabel={FILTER_LABEL[FILTER_OF[open.kind]]} open key={open.key} /> : undefined}
      />
    </section>
  );
}
