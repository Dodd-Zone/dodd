"use client";

// Under what waits: the last decisions, as the History tab has them (frame 0037). They come after the list and never hold it up: until they are
// there nothing stands here, and what goes wrong with them is one line.

import Link from "next/link";
import { useState } from "react";
import { RowList, SectionHeader, TextLink } from "@dodd/ui";
import type { RowClock } from "@/components/page/ListPage";
import { usePageView, type Loading } from "@/components/page/use-page-view";
import type { RecentDecisions } from "@/lib/pages/review-history";
import { historyHref } from "@/lib/pages/review-links";
import { firstNames } from "@/lib/pages/words";
import { DECIDED_LAYOUT, DecidedRow } from "./ReviewHistory";

const TITLE = "Recently decided";

export function RecentlyDecided({ view: given, clock }: { view: Loading<RecentDecisions>; clock: RowClock }) {
  const arrived = usePageView<RecentDecisions>(given, { rows: [] });
  // The last ones stay until the next reading is there.
  const [view, setView] = useState(arrived);
  if (arrived && arrived !== view) setView(arrived);
  if (!view || !(view.rows.length || view.partial.length || view.error)) return null;
  const wrong = view.error ? "The last decisions can't be read now." : view.partial.length ? `A newer decision may be missing: ${firstNames([...new Set(view.partial.map((p) => p.name))])} can't be read.` : null;
  return (
    <section className="rq-recent" aria-label={TITLE}>
      <SectionHeader title={TITLE} level={2} action={<TextLink as={Link} kind="more" href="/review?tab=history" label="All history" />} />
      {wrong ? <p className="rq-line rq-by">{wrong}</p> : null}
      {view.rows.length ? <RowList label={TITLE} layout={DECIDED_LAYOUT}>{view.rows.map((r) => <DecidedRow key={r.key} row={r} clock={clock} as={Link} href={historyHref(r.key)} />)}</RowList> : null}
    </section>
  );
}
