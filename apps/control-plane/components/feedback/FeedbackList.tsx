"use client";

// System > Feedback (frame 0062): the reports that are kept in this workspace. A row opens the report beside the list. A report
// that waits for approval is decided in Review; one that can't be read is rejected here. What can be filtered is
// lib/pages/feedback-fields.ts. Pinned by e2e/specs/39-feedback-list.spec.mjs.

import Link from "next/link";
import { OwnerMark, Row, Time, type RowLayout } from "@dodd/ui";
import { ListPage } from "@/components/page/ListPage";
import { useRecordPanel } from "@/components/page/RecordPanel";
import type { Loading } from "@/components/page/use-page-view";
import { feedbackFields, type FeedbackPage, type ListedFeedback } from "@/lib/pages/feedback-fields";
import { FEEDBACK, KindTag, statusOf } from "./FeedbackPanel";

const NOUN = ["report", "reports"] as const;
/** The widths hold what usually stands in them, so the columns are in line. */
const LAYOUT: RowLayout = { lead: 112, cells: [120, 64, { width: 72, end: true }], status: 104 };

export function FeedbackList({ view }: { view?: Loading<FeedbackPage> }) {
  const report = useRecordPanel(FEEDBACK);
  return (
    <ListPage<FeedbackPage>
      view={view}
      noun={NOUN}
      layout={LAYOUT}
      fields={feedbackFields}
      skeleton={{ rows: 8 }}
      none="No feedback yet"
      row={(r: ListedFeedback, clock) => (
        <Row
          key={r.id} as={Link} {...report.link(r.id)} lead={<KindTag kind={r.kind} />} title={r.title} status={statusOf(r)}
          // Several that can't be read would otherwise look alike.
          note={r.kind ? undefined : r.id}
          meta={[
            r.page,
            r.who && <OwnerMark key="who" owner={r.who} />,
            r.at && <Time key="at" value={r.at} {...clock} format="ago" exact="row" />,
          ]}
        />
      )}
      record={report.record}
      panel={report.panel}
    />
  );
}
