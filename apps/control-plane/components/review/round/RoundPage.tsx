"use client";

// The page of a round of questions, /review/round/<id>: many questions of one agent, answered in any order, looked through and then sent.
// Styles: app/styles/dodd-round.css. Browser tests: e2e/specs/38-review-round.spec.mjs.

import { useSearchParams } from "next/navigation";
import { useMemo } from "react";
import { Tag, type RecordHeaderProps } from "@dodd/ui";
import { isRoundOpen } from "@dodd/tasks/round-model";
import { RecordPage } from "@/components/page/RecordPage";
import { RecordFrame, type RecordKind } from "@/components/page/RecordPanel";
import type { Loading } from "@/components/page/use-page-view";
import { PageTitle } from "@/components/shell/TopBar";
import type { RoundPage as RoundRecord } from "@/lib/pages/rounds";
import { queueHref } from "@/lib/pages/review-links";
import { clean } from "@/lib/review-queue";
import { Asked, Since } from "../parts";
import { RoundForm } from "./RoundForm";

const headerOf = ({ round, askedBy, project }: RoundRecord): RecordHeaderProps => ({
  title: clean(round.title), recordKey: project ?? undefined,
  status: round.withdrawn ? { kind: "off", label: round.withdrawn.by === "me" ? "Dismissed" : "Withdrawn" } : isRoundOpen(round) ? undefined : { kind: "done", label: "All sent" },
  facts: [
    <Tag key="kind" kind="kind" label="Questions" />, <Asked key="by" kind="round" by={askedBy} />,
    <Since key="since" value={round.created} format={isRoundOpen(round) ? "waited" : "ago"} />,
  ],
});

const ROUND: RecordKind<RoundRecord> = {
  noun: "round of questions",
  idIsNoName: true,
  param: "round",
  words: { missing: "There is no round of questions under this address.", gone: "The file of this round is gone. What you see is from before." },
  from: "/api/rounds/record",
  all: { href: "/review", label: "What waits" },
  of: () => "",
  header: headerOf,
  sections: (record) => <RoundForm key={record.round.id} record={record} />,
};

/** `id`: "round:R-…", as Review names it. */
export function RoundPage({ id, view }: { id: string; view: Loading<RoundRecord> }) {
  const queue = queueHref(new URLSearchParams(useSearchParams()));
  const kind = useMemo(() => ({ ...ROUND, all: { href: queue, label: "What waits" } }), [queue]);
  return <RecordPage<RoundRecord> kind={kind} id={id} view={view} trail={() => [{ href: queue, label: "Review" }]} events="/api/rounds/events" />;
}

const ON_ITS_WAY = { record: null, state: "loading", gone: false, reading: true, read: async () => {} } as const;
/** The same page before it is there. */
export function RoundLoading() {
  const queue = queueHref(new URLSearchParams(useSearchParams()));
  return (
    <>
      <PageTitle inPage title="Questions" trail={[{ href: queue, label: "Review" }]} />
      <div className="dodd-page dodd-record"><RecordFrame<RoundRecord> kind={ROUND} id="round" read={ON_ITS_WAY} /></div>
    </>
  );
}
