"use client";

// The Sessions list (frame 0056): the sessions of Claude Code, Codex, T3 Code and the jobs in one list, newest first. It begins with the
// owner's own; those that agents started stand under "Started by". Subagents unfold below their session. As in the Feed the server filters
// and searches, so this file reads again when the address changes, and has the Show more that raises `limit`.
// Pinned by scripts/sessions-page.selftest.ts and e2e/specs/42-sessions-list.spec.mjs.

import { useSearchParams } from "next/navigation";
import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Button, Icon, InlineAlert, refuseSecondPress, Row, ShowMore, Tag, Time } from "@dodd/ui";
import { useFeedRead } from "@/components/activity/use-feed-read";
import { notAnswering } from "@/components/page/away";
import { ListPage, type RowClock } from "@/components/page/ListPage";
import { ListContext } from "@/components/page/record-context";
import { useRecordPanel } from "@/components/page/RecordPanel";
import { useRegularRead } from "@/components/page/use-regular-read";
import { usePageView, type Loading } from "@/components/page/use-page-view";
import { writeFilters } from "@/lib/filter-params";
import { notThere, specOf } from "@/lib/pages/list-spec";
import type { PageView } from "@/lib/pages/page-view";
import {
  filtersOf, foundIn, isNarrowed, lengthWords, tellsMore, limitSpec, listed, MOST, PAGE, readSessionsAddress, rowOf, searchLine, sessionFields, WHERE,
  type ListedSession, type SessionValues,
} from "@/lib/pages/session-fields";
import type { SessionsPage } from "@/lib/pages/sessions";
import { counted } from "@/lib/pages/words";
import { SESSION, sessionStatus } from "./SessionRecord";

type Shown = PageView<Omit<SessionsPage, "rows"> & { rows: ListedSession[] }>;

/** No event says that a session began or went on, so the list is read again now and then, and soon while the search is still being prepared. */
const AGAIN_MS = 60_000;
const SOON_MS = 2_000;
/** How long a session was is counted after the first look at it: this often the list is read soon for the lengths that are missing. */
const EARLY_READS = 3;
/** More than there can be: the server says how many rows there are, and Show more asks it for the next. */
const ALL_ROWS = 100_000;

const LAYOUT = { lead: 88, key: 112, cells: [80, 80], status: 104 };
const CLEAR = { q: "", where: [], project: [], status: "", by: "" };
const write = (patch: Partial<typeof CLEAR>) => {
  const spec = specOf(sessionFields());
  // Only what changes: the projects may not be known yet.
  writeFilters(Object.fromEntries(Object.entries(spec).filter(([name]) => name in patch)), patch as Record<string, string>);
};

/** One more read in a moment, after the `reads`th, while something is still being prepared. */
function useSoon(reads: number, wanted: boolean, read: () => void) {
  const latest = useRef(read);
  useEffect(() => { latest.current = read; });
  useEffect(() => {
    if (!wanted) return;
    const soon = setTimeout(() => { if (!document.hidden) latest.current(); }, SOON_MS);
    return () => clearTimeout(soon);
  }, [reads, wanted]);
}

function Excerpt({ text, words }: { text: string; words: string }) {
  return <span className="dodd-session-excerpt">{foundIn(text, words).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part))}</span>;
}

/** The open session is read again when its row says that something happened, and not with every reading of the list. One that has no row here is read once a minute. */
function ReadWithRow({ row, children }: { row?: ListedSession; children: ReactNode }) {
  const host = useContext(ListContext);
  const asOf = row ? [row.lastAt, row.live, row.parent === null && row.subagents].join(" ") : host.asOf?.slice(0, 16);
  const own = useMemo(() => ({ ...host, asOf }), [host, asOf]);
  return <ListContext.Provider value={own}>{children}</ListContext.Provider>;
}

export function SessionsList({ view: given }: { view?: Loading<SessionsPage> }) {
  const query = useSearchParams();
  const { record, panel, link } = useRecordPanel(SESSION);
  const address = record.id;
  const arrived = usePageView<SessionsPage>(given, { rows: [], projects: [], read: "", more: false, total: 0, all: 0, search: null });
  // The rows of before stay until the new ones are read.
  const [last, setLast] = useState(arrived);
  const [view, setView] = useState(arrived?.error ? null : arrived);
  const [reads, setReads] = useState(0);
  /** The reading after which Retry was pressed: the next one ends it, and so does a dashboard that doesn't answer. */
  const [pressed, setPressed] = useState(-1);
  const [unanswered, setUnanswered] = useState(-1);
  if (arrived && arrived !== last) {
    setLast(arrived);
    setReads(reads + 1);
    if (!arrived.error) setView(arrived);
  }

  const values = readSessionsAddress(view?.projects ?? [], query);
  const wanted = view ? JSON.stringify(values) : undefined;
  const read = view ? (JSON.parse(view.read) as SessionValues) : undefined;
  const more = values.limit !== read?.limit;
  const { reading, failed, retry } = useFeedRead(query.toString(), wanted, view?.read, more);
  const building = Boolean(view?.search?.building);
  useRegularRead(last?.asOf, retry, AGAIN_MS);
  useSoon(reads, building || (reads < EARLY_READS && Boolean(view?.rows.some((s) => s.activeMs === null))), retry);
  const filtering = reading && filtersOf(wanted!) !== filtersOf(view!.read);

  const [folds, setFolds] = useState<Record<string, boolean>>({});
  const shown = useMemo<Shown | null>(() => view && { ...view, rows: listed(view.rows, folds, address) }, [view, folds, address]);
  const opened = rowOf(shown?.rows ?? [], address);

  const narrowed = Boolean(read && isNarrowed(read));
  const fields = sessionFields(view?.projects);
  const wrong = read ? ([["where", read.where], ["project", read.project], ["status", read.status], ["by", read.by]] as const).flatMap(([name, value]) => notThere(fields[name], value) ?? []) : [];
  const search = view?.search;
  const unfinished = search && search.searched < search.of ? search : null;
  const none = !narrowed ? (view?.all ? "No session you started is on this computer (transcripts expire)" : "No sessions yet. Sessions of Claude Code and Codex on this computer appear here by themselves.")
    : read?.where.includes("antigravity") ? "Sessions of Antigravity are not in this list"
    : unfinished ? (unfinished.building ? "Nothing found so far. The search is still being prepared." : "Nothing found, but not every session could be searched")
    : `No sessions match these filters${wrong.length ? `. ${wrong.join(". ")}.` : ""}`;
  const start = narrowed || view?.all ? (
    <Button onClick={(e) => {
      refuseSecondPress(e.nativeEvent);
      write(narrowed ? CLEAR : { by: "all" });
      document.querySelector<HTMLElement>(".dodd-page input[type='search']")?.focus();
    }}>{narrowed ? "Clear filters" : "Show all sessions"}</Button>
  ) : undefined;
  const toolbar = {
    view: <span data-part="searching" role="status">{filtering ? "Searching…" : ""}</span>,
    // The server counts: subagents are rows here, and no sessions of their own.
    ...(view ? { shown: view.total, total: view.all } : undefined),
  };

  const row = (s: ListedSession, clock: RowClock) => (
    <Row
      key={s.id} {...link(s.id)} selected={s === opened} title={s.title}
      className={s.parent === null ? undefined : "dodd-subagent"}
      lead={s.parent === null ? <Tag label={WHERE[s.where]} kind="kind" /> : "Subagent"}
      recordKey={s.parent === null ? [s.project, s.taskKey].filter(Boolean).join(" ") || undefined : undefined}
      note={s.excerpt && tellsMore(s.excerpt, s.title) ? <Excerpt text={s.excerpt} words={read?.q ?? ""} /> : undefined}
      meta={[<Time key="at" value={s.lastAt} {...clock} format="ago" exact="row" />, lengthWords(s.activeMs)]}
      status={sessionStatus(s)}
      actions={s.parent === null && s.subagents ? (
        <Button variant="quiet" aria-expanded={s.unfolded} aria-label={`${counted(s.subagents, "subagent")} of ${s.title}`} onClick={() => setFolds({ ...folds, [s.id]: !s.unfolded })}>
          {counted(s.subagents, "subagent")}<Icon name="chevron-down" />
        </Button>
      ) : undefined}
    />
  );

  return (
    <ListPage<Shown>
      // After an error the list says itself that it is read again.
      view={arrived?.error ? (arrived as PageView<object> as Shown) : !arrived && last?.error ? undefined : (shown ?? undefined)}
      noun={["session", "sessions"]}
      layout={LAYOUT}
      fields={(v) => sessionFields(v?.projects)}
      row={row}
      record={{ ...record, of: (s) => (s === opened ? address! : s.id) }}
      none={none}
      narrowed={narrowed}
      answers={view ? filtersOf(view.read) : undefined}
      start={start}
      pageSize={ALL_ROWS}
      toolbar={toolbar}
      notes={() => (
        <>
          {failed ? <InlineAlert key="lost" tone="error" text={`${notAnswering()} These are the sessions from before.`} sources={[{ name: "Sessions", reason: "What you chose is read when Dodd answers again" }]} onRetry={retry} /> : null}
          {unfinished ? (
            <InlineAlert
              key="search" tone={unfinished.building ? "info" : "warning"} text={`${unanswered === reads ? `${notAnswering()} ` : ""}${searchLine(unfinished)}`}
              // One that is tried again keeps the button, busy, and with it the focus. There is none where a press can't help.
              onRetry={!unfinished.retry ? undefined : async () => {
                setPressed(reads);
                setUnanswered(-1);
                if (await retry()) return;
                setPressed(-1);
                setUnanswered(reads);
              }} retrying={unfinished.building || pressed === reads}
            />
          ) : null}
        </>
      )}
      after={({ more: older }) => {
        const n = view!.rows.length;
        if (older && read?.limit === String(MOST)) return <InlineAlert tone="info" text={`These are the newest ${n} sessions. Search or choose a filter to find older ones.`} />;
        if (!older && n <= PAGE) return null;
        return <ShowMore state={!older ? "end" : more && reading ? "loading" : "idle"} onMore={() => writeFilters(limitSpec, { limit: String(Math.min(MOST, (Math.floor(n / PAGE) + 1) * PAGE)) })} />;
      }}
      panel={panel && <ReadWithRow row={opened}>{panel}</ReadWithRow>}
    />
  );
}
