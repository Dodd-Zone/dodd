"use client";

// The Sessions list (frame 0056): the sessions of Claude Code, Codex, T3 Code and the jobs in one list, newest first. It begins with the
// owner's own; those that agents started stand under "Started by". Subagents unfold below their session. As in the Feed the server filters
// and searches, so this file reads again when the address changes, and has the Show more that raises `limit`.
// Pinned by scripts/sessions-page.selftest.ts and e2e/specs/42-sessions-list.spec.mjs.

import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Icon, InlineAlert, refuseSecondPress, Row, ShowMore, Tag, Time } from "@dodd/ui";
import { useFeedRead } from "@/components/activity/use-feed-read";
import { ListPage, type RowClock } from "@/components/page/ListPage";
import { useOpenRecord } from "@/components/page/use-open-record";
import { usePageView, type Loading } from "@/components/page/use-page-view";
import { writeFilters } from "@/lib/filter-params";
import { notThere, specOf } from "@/lib/pages/list-spec";
import type { PageView } from "@/lib/pages/page-view";
import {
  filtersOf, foundIn, isNarrowed, lengthWords, tellsMore, limitSpec, listed, MOST, PAGE, readSessionsAddress, rowOf, sessionFields, WHERE,
  type ListedSession, type SessionValues,
} from "@/lib/pages/session-fields";
import type { SessionsPage } from "@/lib/pages/sessions";
import { counted } from "@/lib/pages/words";
import { SessionPanel } from "./SessionPanel";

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

/** Reads the page again by itself while somebody looks at it. `reads`: how often it was read, so that each answer sets the clock anew. */
function useReadAgain(asOf: string | undefined, reads: number, soon: boolean, read: () => void) {
  const latest = useRef(read);
  useEffect(() => { latest.current = read; });
  useEffect(() => {
    if (!asOf) return;
    const look = () => { if (!document.hidden) latest.current(); };
    const back = () => { if (Date.now() - Date.parse(asOf) > AGAIN_MS) look(); };
    const next = soon ? setTimeout(look, SOON_MS) : undefined;
    const clock = setInterval(look, AGAIN_MS);
    document.addEventListener("visibilitychange", back);
    return () => {
      clearTimeout(next);
      clearInterval(clock);
      document.removeEventListener("visibilitychange", back);
    };
  }, [asOf, reads, soon]);
}

function Excerpt({ text, words }: { text: string; words: string }) {
  return <span className="dodd-session-excerpt">{foundIn(text, words).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part))}</span>;
}

const statusOf = (s: ListedSession) =>
  s.live ? { kind: "running", label: "Working now" } as const : s.parent !== null && s.outcome ? { kind: s.outcome, label: s.outcome === "done" ? "Done" : "Failed" } as const : undefined;

export function SessionsList({ view: given }: { view?: Loading<SessionsPage> }) {
  const query = useSearchParams();
  const { id: address, open, close, link } = useOpenRecord("session");
  const arrived = usePageView<SessionsPage>(given, { rows: [], projects: [], read: "", more: false, total: 0, all: 0, search: null });
  // The rows of before stay until the new ones are read.
  const [last, setLast] = useState(arrived);
  const [view, setView] = useState(arrived?.error ? null : arrived);
  const [reads, setReads] = useState(0);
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
  useReadAgain(last?.asOf, reads, building || (reads < EARLY_READS && Boolean(view?.rows.some((s) => s.activeMs === null))), retry);
  const filtering = reading && filtersOf(wanted!) !== filtersOf(view!.read);

  const [folds, setFolds] = useState<Record<string, boolean>>({});
  const shown = useMemo<Shown | null>(() => view && { ...view, rows: listed(view.rows, folds, address) }, [view, folds, address]);
  const opened = rowOf(shown?.rows ?? [], address);

  const narrowed = Boolean(read && isNarrowed(read));
  const fields = sessionFields(view?.projects);
  const wrong = read ? ([["where", read.where], ["project", read.project], ["status", read.status], ["by", read.by]] as const).flatMap(([name, value]) => notThere(fields[name], value) ?? []) : [];
  const search = view?.search;
  const unfinished = search && search.searched < search.of ? search : null;
  const none = !narrowed ? (view?.all ? "You have not started a session yet" : "No sessions yet. Sessions of Claude Code and Codex on this computer appear here by themselves.")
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
      status={statusOf(s)}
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
      record={{ id: address, of: (s) => (s === opened ? address! : s.id), open }}
      none={none}
      narrowed={narrowed}
      start={start}
      pageSize={ALL_ROWS}
      toolbar={toolbar}
      notes={() => (
        <>
          {failed ? <InlineAlert key="lost" tone="error" text="The dashboard does not answer. These are the sessions from before." sources={[{ name: "Sessions", reason: "What you chose is read when the dashboard answers again" }]} onRetry={retry} /> : null}
          {unfinished ? (
            <InlineAlert
              key="search" tone={unfinished.building ? "info" : "partial"}
              text={`Searched ${unfinished.searched} of ${counted(unfinished.of, "session")}${unfinished.building ? ". The others follow by themselves." : ""}`}
              sources={unfinished.building && !unfinished.reason ? undefined : [{ name: "Search", reason: unfinished.reason ?? "Files of the others can't be read." }]}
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
      panel={address ? <SessionPanel key={address} address={address} row={opened} onClose={close} /> : undefined}
    />
  );
}
