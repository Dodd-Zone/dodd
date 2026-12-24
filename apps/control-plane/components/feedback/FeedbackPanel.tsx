"use client";

// One feedback report: what was written, what was attached, and the way to what can still be done with it. The technical details
// and the picture are shown as they were kept.

import Link from "next/link";
import { useContext, useRef, useState } from "react";
import { Button, CodeBlock, InlineAlert, InlineConfirm, OwnerMark, PanelSection, Tag, TextLink, Time, type StatusName } from "@dodd/ui";
import { RecordFooter } from "@/components/page/DraftBar";
import { ListContext, RecordContext, useChange } from "@/components/page/record-context";
import type { RecordKind } from "@/components/page/RecordPanel";
import { toast } from "@/components/shell/ToastHost";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import { aboutOf } from "@/lib/feedback-draft";
import { FEEDBACK_KIND_NAMES } from "@/lib/feedback-words";
import { resolveNav } from "@/lib/nav";
import type { FeedbackRecord } from "@/lib/pages/feedback";
import { STATE_WORDS, UNREAD_TITLE, type ListedFeedback } from "@/lib/pages/feedback-fields";
import { reviewHref } from "@/lib/pages/review-links";
import { answeredWith } from "@/lib/pages/words";

type At = { level: 2 | 3 };
type Readable = Extract<FeedbackRecord, { unread?: undefined }>;

const NAV = resolveNav().destinations;

export function KindTag({ kind }: { kind: ListedFeedback["kind"] }) {
  return <Tag label={kind ? FEEDBACK_KIND_NAMES[kind] : "Unknown"} className={kind ? `feedback-kind feedback-${kind}` : "feedback-kind"} />;
}

export function statusOf({ state }: Pick<ListedFeedback, "state">): { kind: StatusName; label: string } {
  if (!state) return { kind: "attention", label: "Can't be read" };
  return { kind: state === "waiting" ? "waiting" : "done", label: STATE_WORDS[state] };
}

/** Under the title: the kind, who wrote it, and when. */
function Sent({ kind, who, at }: Pick<ListedFeedback, "kind" | "who" | "at">) {
  const { asOf } = useContext(ListContext);
  const timeZone = useWorkspaceZone() ?? "UTC";
  return (
    <div className="feedback-sent">
      <KindTag kind={kind} />
      {who ? <OwnerMark owner={who} /> : null}
      {at ? <Time value={at} now={asOf ?? at} timeZone={timeZone} format="ago" /> : null}
    </div>
  );
}

function Text({ title, text, level }: { title: string; text: string } & At) {
  return (
    <PanelSection title={title} level={level}>
      <p className="feedback-said" dir="auto">{text}</p>
    </PanelSection>
  );
}

function Picture({ id }: { id: string }) {
  const [broken, setBroken] = useState(false);
  return (
    <figure className="feedback-image">
      <figcaption>Image</figcaption>
      {broken ? <p className="dodd-none">The picture can&apos;t be read.</p> : (
        // eslint-disable-next-line @next/next/no-img-element -- a picture of the workspace, not one to optimise
        <img className="feedback-picture" src={`/api/feedback/${id}/image`} alt="The picture attached to the report" onError={() => setBroken(true)} />
      )}
    </figure>
  );
}

function Attachments({ report: { id, page, record, link, details, image, by }, level }: { report: Readable } & At) {
  const session = by.who === "agent" ? by.session : null;
  return (
    <PanelSection title="Attachments" level={level}>
      {page || record || session ? (
        <dl className="dodd-linked">
          {link ? <div><dt>Page and record</dt><dd><TextLink as={Link} href={link} label={aboutOf(link, NAV).name} /></dd></div> : (
            <>
              {page ? <div><dt>Page</dt><dd>{page}</dd></div> : null}
              {record ? <div><dt>Address</dt><dd>{record}</dd></div> : null}
            </>
          )}
          {session ? <div><dt>Session</dt><dd><TextLink as={Link} href={`/sessions?session=${encodeURIComponent(session)}`} label={by.label || "Open session"} /></dd></div> : null}
        </dl>
      ) : null}
      {details ? <CodeBlock name="Technical details" code={details} numbers={false} /> : <p className="dodd-none">No technical details.</p>}
      {image ? <Picture key={id} id={id} /> : null}
    </PanelSection>
  );
}

/** A report that can't be read can only be rejected, as the bytes it has now. */
function RejectUnread({ id, digest }: { id: string; digest: string }) {
  const record = useContext(RecordContext);
  const { change, busy, error } = useChange();
  const answered = useRef(false);
  const reject = () => void change(async () => {
    answered.current = false;
    const res = await fetch(`/api/feedback/${id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "reject", expected: digest }) });
    // A server in between speaks for itself, not for the dashboard.
    if (res.status === 502 || res.status === 504) throw new Error("The dashboard did not answer. Check the connection, then try again.");
    answered.current = true;
    if (!res.ok) {
      const why = ((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? answeredWith(res.status);
      throw new Error(res.status === 500 ? `${why.replace(/\.?$/, ".")} Try again in a moment.` : why);
    }
    toast("Report rejected");
    record?.leave();
  }, () => (answered.current ? "The report was not rejected" : "Whether the report was rejected is not known"));
  return (
    <RecordFooter>
      {/* A column with room between: the button's focus ring stays clear of the error. */}
      <div className="feedback-foot">
        {error ? <InlineAlert tone="error" text={error.startsWith("The dashboard did not answer") ? error : `Not rejected. ${error}`} /> : null}
        {record?.current ? (
          <InlineConfirm
            record={id} tone="destructive" layout="stacked" busy={busy} busyLabel="Rejecting…"
            question="Delete this report for good? It can't be read, so there is no copy of it." confirmLabel="Reject" onConfirm={reject}
            trigger={<Button variant="destructive">Reject</Button>}
          />
        ) : null}
      </div>
    </RecordFooter>
  );
}

export const FEEDBACK: RecordKind<FeedbackRecord, ListedFeedback> = {
  noun: "report",
  param: "report",
  from: "/api/feedback/record",
  all: { href: "/system?tab=feedback", label: "All reports" },
  of: (row) => row.id,
  known: (row) => ({ title: row.title, recordKey: row.id, status: statusOf(row), details: <Sent {...row} /> }),
  header: (report) => (report.unread !== undefined
    ? { title: UNREAD_TITLE, recordKey: report.id, status: statusOf({ state: null }) }
    : { title: report.title, recordKey: report.id, status: statusOf(report), details: <Sent kind={report.kind} who={report.by.who} at={report.at} /> }),
  sections: (report, at) => (report.unread !== undefined ? (
    <>
      <PanelSection title="Why" {...at}>
        <p className="feedback-said">
          {!report.digest ? "This report's file can't be read. Nothing can be done with it until it can."
            : `This report can't be shown: ${report.unread}.${report.unread.includes("newer Dodd") ? " An update of Dodd may make it readable." : ""}`}
        </p>
      </PanelSection>
      {report.digest ? <RejectUnread id={report.id} digest={report.digest} /> : null}
    </>
  ) : (
    <>
      <Text title="What happened" text={report.happened} {...at} />
      {report.expected ? <Text title={report.by.who === "agent" ? "What was expected" : "What you expected"} text={report.expected} {...at} /> : null}
      <Attachments report={report} {...at} />
      <div className="dodd-panel-section"><p className="dodd-none">This report stays in this workspace. Nothing is sent.</p></div>
      {report.state === "waiting" ? (
        <RecordFooter>
          <p className="feedback-waits">Waiting for approval · <TextLink as={Link} href={reviewHref("feedback", [report.id])} label="Review" /></p>
        </RecordFooter>
      ) : null}
    </>
  )),
};
