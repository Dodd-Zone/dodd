"use client";

// One item of the Review page at an address of its own, /review/<kind>/<id>: what its panel shows and decides, as a whole page. There is no queue
// beside it, so after a decision nothing opens by itself, and the page leads back to the queue it came from.

import { useParams, useSearchParams } from "next/navigation";
import { useMemo } from "react";
import { RecordPage } from "@/components/page/RecordPage";
import { RecordFrame } from "@/components/page/RecordPanel";
import type { Loading } from "@/components/page/use-page-view";
import { PageTitle } from "@/components/shell/TopBar";
import type { OpenedItem } from "@/lib/pages/review";
import { queueHref } from "@/lib/pages/review-links";
import { idOf } from "@/lib/pages/words";
import { AtLeast, DecisionsContext, useDecisions, useFollow } from "./decisions";
import { REVIEW_ITEM } from "./ReviewPanel";

const WORDS = { ...REVIEW_ITEM.words!, missing: "Nothing waits under this address. It never did, or nothing records what became of it." };
/** There is no next one here to open. */
const STAY = () => {};

export function ReviewItemPage({ id, view }: { id: string; view: Loading<OpenedItem> }) {
  const queue = queueHref(new URLSearchParams(useSearchParams()));
  const decisions = useDecisions(STAY, queue);
  const follow = useFollow(decisions);
  const kind = useMemo(() => ({ ...REVIEW_ITEM, follow, words: WORDS, all: { href: queue, label: "What waits" } }), [follow, queue]);
  return (
    <DecisionsContext.Provider value={decisions}>
      {/* What else waits isn't read here, so nobody says that nothing does. */}
      <AtLeast.Provider value><RecordPage<OpenedItem> kind={kind} id={id} view={view} trail={() => [{ href: queue, label: "Review" }]} /></AtLeast.Provider>
    </DecisionsContext.Provider>
  );
}

const ON_ITS_WAY = { record: null, state: "loading", gone: false, reading: true, read: async () => {} } as const;
/** The same page before it is there. */
export function ReviewItemLoading() {
  const { kind, id } = useParams<{ kind: string; id: string[] }>();
  const queue = queueHref(new URLSearchParams(useSearchParams()));
  const ref = id.map(idOf).join("/");
  return (
    <>
      <PageTitle inPage title={ref} trail={[{ href: queue, label: "Review" }]} />
      <div className="dodd-page dodd-record"><RecordFrame<OpenedItem> kind={REVIEW_ITEM} id={`${kind}:${ref}`} read={ON_ITS_WAY} /></div>
    </>
  );
}
