"use client";

// Review's History tab (frame 0038): everything that was decided, newest first. A row opens the decision beside the list, read-only. Two
// things can be asked for here: to put back the files of an applied knowledge update, which waits as an update of its own, and to close an
// idea that became an issue or a task once it is built.
// Pinned by e2e/specs/38-review-history.spec.mjs.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useContext, useEffect, useRef, useState } from "react";
import { Key, PanelSection, RiskMark, Row, RowFact, Status, TabList, TabPanel, Tag, TextLink, Time, type RecordHeaderProps, type RowListProps, type RowProps, type StatusProps } from "@dodd/ui";
import { RecordFooter } from "@/components/page/DraftBar";
import { ListPage, type RowClock } from "@/components/page/ListPage";
import { RecordContext } from "@/components/page/record-context";
import { useRecordPanel, type RecordKind } from "@/components/page/RecordPanel";
import type { Loading } from "@/components/page/use-page-view";
import { toast } from "@/components/shell/ToastHost";
import { RenderedDocument } from "@/components/ui/RenderedDocument";
import { NONE } from "@/lib/filter-params";
import { choose, search, several, type ListFields } from "@/lib/pages/list-spec";
import type { DecidedItem, HistoryPage, HistoryRow } from "@/lib/pages/review-history";
import { counted } from "@/lib/pages/words";
import { outcomeOf, send } from "@/lib/review-decision";
import type { ReviewHistoryRow, ReviewOutcome, ReviewRestore } from "@/lib/review-history";
import { KIND_NAMES, REVIEW_KINDS, type ReviewAskedBy } from "@/lib/review-queue";
import { Asking, MarkDone, NotMarked } from "./Asking";
import { Asked, Compare, Facts, Files, Panes, Revision, Since, Texts } from "./parts";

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
  // Those there are. "Made a task" and "Sent as an issue" are the ideas that nobody has marked as done yet: a link asks for them also when none is left.
  outcome: several("Outcome", Object.entries(OUTCOME).filter(([value]) => value === "issue" || value === "task" || view?.rows.some((r) => r.outcome === value)).map(([value, { label }]) => ({ value, label: String(label) })), (r) => r.outcome),
  project: choose("Project", [...new Set((view?.rows ?? []).map(projectOf))], projectOf, "No project"),
});

/** `askedBy`: of the decision once it is read; its row doesn't say. */
export const decidedHeader = (r: ReviewHistoryRow, askedBy?: ReviewAskedBy | null): RecordHeaderProps => ({
  title: r.title, recordKey: r.project ?? undefined, status: OUTCOME[r.outcome],
  facts: [
    <Tag key="kind" kind="kind" label={KIND_NAMES[r.kind][0]} />,
    r.posted ? <RiskMark key="risk" risk="public" /> : null,
    askedBy ? <Asked key="asked" kind={r.kind} by={askedBy} /> : null,
    r.decidedAt ? <Since key="at" value={r.decidedAt} format="ago" /> : <span key="at" className="rq-by">When isn&apos;t recorded</span>,
    r.decidedBy ? <span key="by" className="rq-by">by {WHO[r.decidedBy]}</span> : null,
  ],
});

const DECIDED: RecordKind<DecidedItem, HistoryRow> = {
  noun: "decision",
  idIsNoName: true,
  param: "item",
  parts: ["pane", "file"],
  words: { missing: "Nothing that was decided has this address. It may still wait, or nothing records what became of it." },
  from: "/api/review/history/record",
  all: { href: "/review?tab=history", label: "History" },
  of: (row) => row.key,
  known: decidedHeader,
  header: ({ row, files, askedBy }) => ({ ...decidedHeader(row, askedBy), tabs: files.length ? <Panes files={files}><TabList label="Parts of this decision" /></Panes> : undefined }),
  sections: (item, at) => <Decision item={item} {...at} />,
};

function Decision({ item, level }: { item: DecidedItem; level: 2 | 3 }) {
  const { files, restore, sent } = item;
  const summary = <Summary item={item} level={level} />;
  return (
    <>
      {files.length ? (
        <Panes files={files}>
          <TabPanel tab="summary">{summary}</TabPanel>
          <TabPanel tab="compare"><Compare files={files} after="After" /></TabPanel>
        </Panes>
      ) : summary}
      <Revision revision={item.revision} detail={files.length ? counted(files.length, "file") : undefined} />
      {restore ? <RecordFooter><Restore key={restore.proposalId} restore={restore} /></RecordFooter> : null}
      {sent ? <RecordFooter><MarkDone key={sent.cid} sent={sent} /></RecordFooter> : item.row.kind === "proposal" ? <NotMarked cid={item.row.id.slice("proposal:".length)} said={item.texts.map((t) => t.value)} /> : null}
    </>
  );
}

function Summary({ item: { row, text, facts, texts, files, gone, sent }, level }: { item: DecidedItem; level: 2 | 3 }) {
  // What the row says beside its title is in the texts or the files already, where there are any, and the address of a sent idea is in the link under it.
  const line = texts.length || files.length || (row.kind === "proposal" && row.target && row.detail?.endsWith(row.target.href)) ? null : row.detail;
  return (
    <>
      {text !== null ? <PanelSection title="What was asked" level={level}><RenderedDocument html={text} headingLevel={level === 2 ? 3 : 4} /></PanelSection> : null}
      <Facts facts={facts} />
      <Texts texts={texts} level={level} />
      {sent?.advised ? (
        <PanelSection title="Suggested by the monthly review" level={level}>
          <p className="rq-line">{sent.advised.label}</p>
          {sent.advised.note ? <p className="rq-line">{sent.advised.note}</p> : null}
        </PanelSection>
      ) : null}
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
const proposing = new Set<string>();
/** Asks to put the files back as they were. It writes none of them: it makes an update that waits. */
function Restore({ restore: { action, project, proposalId, expectedDigest } }: { restore: ReviewRestore }) {
  const router = useRouter();
  const { read } = useContext(RecordContext)!;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The update it made. */
  const [made, setMade] = useState<string | null>(null);
  const live = useRef(false);
  const here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  const propose = async (reason: string): Promise<boolean> => {
    if (live.current) return false;
    if (proposing.has(proposalId)) {
      setError("It is being proposed already. Look under Waiting in a moment.");
      return false;
    }
    live.current = true;
    proposing.add(proposalId);
    setBusy(true);
    setError(null);
    const answer = await send({ method: "POST", path: "/api/knowledge-updates", body: { action, project, proposalId, expectedDigest, reason } });
    live.current = false;
    proposing.delete(proposalId);
    setBusy(false);
    const outcome = answer ? outcomeOf({ label: "Propose restore", effect: "" }, answer.status, answer.body) : { state: "uncertain" as const };
    const id = answer?.body?.id;
    if (outcome.state === "applied" && typeof id === "string") {
      const href = `/review?${new URLSearchParams({ item: `update:${project}/${id}` })}`;
      setMade(href);
      toast("Restore proposed", { action: { label: "Open", onSelect: () => router.push(href) } });
      return true;
    }
    const wrong = outcome.state === "failed" ? outcome.message : "No answer came, so it isn't known whether the restore was proposed. Look under Waiting before you try again.";
    if (here.current) {
      setError(wrong);
      // The files can have changed since: then the next press is about what is there now.
      await read();
    } else toast(wrong, { tone: "error" }); // another decision is open now
    return false;
  };
  if (made) return <p className="rq-line">The restore is under Waiting. <TextLink as={Link} className="rq-way" href={made} label="Open it" /></p>;
  return (
    <Asking
      name={`restore:${proposalId}`} label="Propose restore" busyLabel="Proposing…" question="Why should they be put back?" maxLength={2000} needs="It needs a reason"
      effect="Proposes an update that puts these files back. It then stands under Waiting." busy={busy} error={error} onSend={propose}
    />
  );
}

export const DECIDED_LAYOUT: RowListProps["layout"] = { lead: 272, cells: [0, 48, { width: 88, end: true }, 72], wide: true };
/** One decision as a row, here and under what waits (RecentlyDecided.tsx). */
export function DecidedRow({ row: r, clock, ...link }: { row: HistoryRow; clock: RowClock } & Pick<RowProps, "as" | "href" | "selected" | "linkProps">) {
  return (
    <Row
      {...link} title={r.title}
      lead={<span className="rq-outcome"><Status {...OUTCOME[r.outcome]} /><Tag kind="kind" label={KIND_NAMES[r.kind][0]} /></span>}
      meta={[
        r.posted ? <RiskMark key="risk" risk="public" /> : null,
        r.decidedBy ? <RowFact key="by" text={WHO[r.decidedBy]} /> : null,
        r.decidedAt ? <Time key="at" value={r.decidedAt} {...clock} format="ago" exact="row" /> : null,
        r.project ? <Key key="project" value={r.project} /> : null,
      ]}
    />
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
      layout={DECIDED_LAYOUT}
      skeleton={{ rows: 12 }}
      // A store that can't be read may hold more, and so may the time before the oldest row.
      toolbar={(_, __, read) => ({ atLeast: Boolean(read && (read.partial.length || read.of)) })}
      notes={({ rows, of }) => (of ? <p className="rq-line rq-hint">These are the newest {rows.length} of {of}. Search and filters look only among them.</p> : null)}
      row={(r, clock) => <DecidedRow key={r.key} row={r} clock={clock} {...opened.link(r.key)} />}
      record={opened.record}
      widePanel
      panel={opened.panel}
    />
  );
}
