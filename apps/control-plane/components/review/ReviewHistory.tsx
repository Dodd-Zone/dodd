"use client";

// Review's History tab (frame 0038): everything that was decided, newest first. A row opens the decision beside the list, read-only. The one
// thing that can be asked for here is to put back the files of an applied knowledge update, and that waits as an update of its own.
// Pinned by e2e/specs/38-review-history.spec.mjs.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useContext, useEffect, useRef, useState } from "react";
import { Button, Document, Field, InlineAlert, Key, PanelSection, Row, RowFact, Status, TabList, TabPanel, Tag, Textarea, TextLink, Time, type RecordHeaderProps, type StatusProps } from "@dodd/ui";
import { RecordFooter } from "@/components/page/DraftBar";
import { ListPage } from "@/components/page/ListPage";
import { RecordContext } from "@/components/page/record-context";
import { useRecordPanel, type RecordKind } from "@/components/page/RecordPanel";
import type { Loading } from "@/components/page/use-page-view";
import { useKeptText } from "@/components/shell/leave-guard";
import { toast } from "@/components/shell/ToastHost";
import { NONE } from "@/lib/filter-params";
import { watchPictures } from "@/lib/outside-pictures";
import { choose, search, several, type ListFields } from "@/lib/pages/list-spec";
import type { DecidedItem, HistoryPage, HistoryRow } from "@/lib/pages/review-history";
import { outcomeOf, send } from "@/lib/review-decision";
import type { ReviewHistoryRow, ReviewOutcome, ReviewRestore } from "@/lib/review-history";
import { KIND_NAMES, REVIEW_KINDS } from "@/lib/review-queue";
import { afterSending, useTyped } from "@/lib/typed-text";
import { Compare, Facts, Files, Panes, Since, Texts } from "./parts";

const done = (label: string): StatusProps => ({ kind: "done", label }), no = (label: string): StatusProps => ({ kind: "failed", label }), off = (label: string): StatusProps => ({ kind: "off", label });
const OUTCOME: Record<ReviewOutcome, StatusProps> = {
  answered: done("Answered"), approved: done("Approved"), applied: done("Applied"), kept: done("Kept"), merged: done("Merged"),
  task: done("Made a task"), lesson: done("Sent to lessons"), issue: done("Sent as an issue"), done: done("Already done"),
  rejected: no("Rejected"), declined: no("Declined"), withdrawn: off("Withdrawn"), archived: off("Archived"),
};
const WHO: Record<NonNullable<ReviewHistoryRow["decidedBy"]>, string> = { me: "Me", agent: "Agent", job: "Job" };

const projectOf = (r: HistoryRow) => r.project ?? NONE;
const FIELDS = (view: HistoryPage | undefined): ListFields<HistoryRow> => ({
  q: search("Search decided items", (r) => [r.title, r.detail, r.words, r.project, r.target?.label, OUTCOME[r.outcome].label]),
  kind: several("Kind", REVIEW_KINDS.map((value) => ({ value, label: KIND_NAMES[value][0] })), (r) => r.kind),
  project: choose("Project", [...new Set((view?.rows ?? []).map(projectOf))], projectOf, "No project"),
});

const headerOf = (r: ReviewHistoryRow): RecordHeaderProps => ({
  title: r.title, recordKey: r.project ?? undefined, status: OUTCOME[r.outcome],
  facts: [
    <Tag key="kind" kind="kind" label={KIND_NAMES[r.kind][0]} />,
    r.decidedAt ? <Since key="at" value={r.decidedAt} format="ago" /> : <span key="at" className="rq-by">When isn&apos;t recorded</span>,
    r.decidedBy ? <span key="by" className="rq-by">by {WHO[r.decidedBy]}</span> : null,
  ],
});

const DECIDED: RecordKind<DecidedItem, HistoryRow> = {
  noun: "decision",
  param: "item",
  parts: ["pane", "file"],
  words: { missing: "Nothing that was decided has this address. It may still wait, or nothing records what became of it." },
  from: "/api/review/history/record",
  all: { href: "/review?tab=history", label: "History" },
  of: (row) => row.key,
  known: headerOf,
  header: ({ row, files }) => ({ ...headerOf(row), tabs: files.length ? <Panes files={files}><TabList label="Parts of this decision" /></Panes> : undefined }),
  sections: (item, at) => <Decision item={item} {...at} />,
};

function Decision({ item, level }: { item: DecidedItem; level: 2 | 3 }) {
  const { files, restore } = item;
  const summary = <Summary item={item} level={level} />;
  return (
    <>
      {files.length ? (
        <Panes files={files}>
          <TabPanel tab="summary">{summary}</TabPanel>
          <TabPanel tab="compare"><Compare files={files} after="After" /></TabPanel>
        </Panes>
      ) : summary}
      {restore ? <RecordFooter><Restore key={restore.proposalId} restore={restore} /></RecordFooter> : null}
    </>
  );
}

function Summary({ item: { row, text, facts, texts, files, gone }, level }: { item: DecidedItem; level: 2 | 3 }) {
  const pictures = useRef<HTMLElement>(null);
  useEffect(() => (pictures.current ? watchPictures(pictures.current) : undefined), [text]);
  // What the row says beside its title is in the texts or the files already, where there are any.
  const line = texts.length || files.length ? null : row.detail;
  return (
    <>
      {text !== null ? <PanelSection title="What was asked" level={level}><Document ref={pictures} html={text} headingLevel={level === 2 ? 3 : 4} /></PanelSection> : null}
      <Facts facts={facts} />
      <Texts texts={texts} level={level} />
      {line || row.target || gone ? (
        <div className="dodd-panel-section">
          {line ? <p className="rq-line">{line}</p> : null}
          {row.target ? <p className="rq-line"><Target {...row.target} /></p> : null}
          {gone ? <p className="rq-line rq-by">{gone}</p> : null}
        </div>
      ) : null}
      <Files files={files} words={["added", "removed", "changed"]} level={level} />
    </>
  );
}

const Target = ({ label, href }: { label: string; href: string }) => (/^https?:/i.test(href) ? <TextLink kind="external" className="rq-way" href={href} label={label} /> : <TextLink as={Link} className="rq-way" href={href} label={label} />);

/** What is being asked for now, also by a panel that was closed since: a second press would make a second update. */
const asking = new Set<string>();
/** Asks to put the files back as they were. It writes none of them: it makes an update that waits. */
function Restore({ restore: { action, project, proposalId, expectedDigest } }: { restore: ReviewRestore }) {
  const router = useRouter();
  const { current, read } = useContext(RecordContext)!;
  const [reason, setReason] = useTyped(`restore:${proposalId}`, "");
  const [open, setOpen] = useState(Boolean(reason));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The update it made. */
  const [made, setMade] = useState<string | null>(null);
  const live = useRef(false);
  const here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  useKeptText(Boolean(reason.trim()));
  const propose = async () => {
    if (live.current || !reason.trim()) return;
    if (asking.has(proposalId)) return setError("It is being proposed already. Look under Waiting in a moment.");
    live.current = true;
    asking.add(proposalId);
    setBusy(true);
    setError(null);
    const answer = await send({ method: "POST", path: "/api/knowledge-updates", body: { action, project, proposalId, expectedDigest, reason: reason.trim() } });
    live.current = false;
    asking.delete(proposalId);
    setBusy(false);
    const outcome = answer ? outcomeOf({ label: "Propose restore", effect: "" }, answer.status, answer.body) : { state: "uncertain" as const };
    const id = answer?.body?.id;
    if (outcome.state === "applied" && typeof id === "string") {
      const href = `/review?${new URLSearchParams({ item: `update:${project}/${id}` })}`;
      setReason(afterSending(reason, ""));
      setOpen(false);
      setMade(href);
      return toast("Restore proposed", { action: { label: "Open", onSelect: () => router.push(href) } });
    }
    const wrong = outcome.state === "failed" ? outcome.message : "No answer came, so it isn't known whether the restore was proposed. Look under Waiting before you try again.";
    if (!here.current) return toast(wrong, { tone: "error" }); // another decision is open now
    setError(wrong);
    // The files can have changed since: then the next press is about what is there now.
    await read();
  };
  if (made) return <p className="rq-line">The restore waits in Review. <TextLink as={Link} className="rq-way" href={made} label="Open it" /></p>;
  return (
    <div className="rq-restore">
      {open ? <Field label="Why should they be put back?"><Textarea rows={2} maxLength={2000} autoFocus={!reason} value={reason} readOnly={busy} onChange={(e) => setReason(e.target.value)} /></Field> : null}
      {error ? <InlineAlert tone="error" text={error} /> : null}
      <div data-part="press">
        <p className="rq-line rq-by">Proposes an update that puts these files back. It then waits in Review.</p>
        {open ? <Button variant="quiet" disabledReason={busy ? "It is being proposed" : undefined} onClick={() => setOpen(false)}>Cancel</Button> : null}
        <Button busy={busy} busyLabel="Proposing…" disabledReason={!current ? "What you see is from before" : open && !reason.trim() ? "It needs a reason" : undefined} onClick={() => (open ? void propose() : setOpen(true))}>Propose restore</Button>
      </div>
    </div>
  );
}

export function ReviewHistory({ view }: { view?: Loading<HistoryPage> }) {
  const opened = useRecordPanel(DECIDED);
  return (
    <ListPage<HistoryPage>
      view={view}
      noun={["decided item", "decided items"]}
      none="Nothing was decided yet"
      fields={FIELDS}
      layout={{ lead: 272, cells: [48, { width: 88, end: true }, 72], wide: true }}
      skeleton={{ rows: 12 }}
      // A store that can't be read may hold more, and so may the time before the oldest row.
      toolbar={(_, __, read) => ({ atLeast: Boolean(read && (read.partial.length || read.of)) })}
      notes={({ rows, of }) => (of ? <p className="rq-line rq-hint">These are the newest {rows.length} of {of}. Search and filters look only among them.</p> : null)}
      row={(r, clock) => (
        <Row
          key={r.key} {...opened.link(r.key)} title={r.title}
          lead={<span className="rq-outcome"><Status {...OUTCOME[r.outcome]} /><Tag kind="kind" label={KIND_NAMES[r.kind][0]} /></span>}
          meta={[
            r.decidedBy ? <RowFact key="by" text={WHO[r.decidedBy]} /> : null,
            r.decidedAt ? <Time key="at" value={r.decidedAt} {...clock} format="ago" exact="row" /> : null,
            r.project ? <Key key="project" value={r.project} /> : null,
          ]}
        />
      )}
      record={opened.record}
      widePanel
      panel={opened.panel}
    />
  );
}
