"use client";

// The Feed (frame 0057): what changed, newest first, and who did it. It opens nothing by itself and writes nothing.
// The list is the page kit's. Unlike the other lists the server filters and limits this one, so this file reads again when the address
// changes, counts its rows ("50+" where there are more, "of M" only where M is known), and has the Show more that raises `limit`.
// Pinned by scripts/feed-page.selftest.ts and e2e/specs/33-feed.spec.mjs.

import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { addDays } from "@dodd/tasks/derive";
import { Button, InlineAlert, MultiSelect, refuseSecondPress, ShowMore, timeWords } from "@dodd/ui";
import { notAnswering } from "@/components/page/away";
import { ListPage } from "@/components/page/ListPage";
import { usePageView, type Loading } from "@/components/page/use-page-view";
import { useProjectNames, useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import { NONE, writeFilters } from "@/lib/filter-params";
import type { FeedPage } from "@/lib/pages/feed";
import { feedSpec, filtersOf, isNarrowed, MOST, PAGE, RANGES, readFeedAddress, TYPES, WHO, type FeedValues } from "@/lib/pages/feed-words";
import { notThere, type ListField } from "@/lib/pages/list-spec";
import type { PageView } from "@/lib/pages/page-view";
import { dateInZone } from "@/lib/zone-time";
import { FEED_LAYOUT, FeedRow } from "./FeedRow";
import { KEPT, readAgain } from "./read-again";
import { useFeedPlace } from "./use-feed-place";
import { useFeedRead } from "./use-feed-read";

type Chosen = "type" | "project" | "who";
const FILTERS: Record<Chosen, string> = { type: "Type", project: "Project", who: "Who" };
const optionsOf = (names: Record<string, string>) => Object.entries(names).map(([value, label]) => ({ value, label }));
const write = (patch: Partial<FeedValues>, projects: readonly string[] = []) => {
  const spec = feedSpec(projects);
  // Only what changed: the projects may not be known yet.
  writeFilters(Object.fromEntries(Object.entries(spec).filter(([name]) => name in patch)), patch as Record<string, string>);
};
const CLEAR = { q: "", type: [], project: [], who: [] };

/** What the kit needs to know of the address. No `of` or `words`: the rows it gets are the ones that match. */
const fields = (view?: FeedPage) => {
  const spec = feedSpec(view?.projects ?? []);
  const filter = (name: Chosen): ListField<unknown> => ({ kind: "filter", label: FILTERS[name], param: spec[name], options: [] });
  return { q: { kind: "search", label: "Search the feed", param: spec.q, options: [] } as ListField<unknown>, type: filter("type"), project: filter("project"), who: filter("who") };
};

/** Today in the workspace's zone, also when the page stays open over midnight. */
function useToday(zone: string): string {
  const [, tick] = useState("");
  useEffect(() => {
    const clock = setInterval(() => tick(dateInZone(Date.now(), zone)), 30_000);
    return () => clearInterval(clock);
  }, [zone]);
  return dateInZone(Date.now(), zone);
}

/** What was shown for an answer, with the rows that new ones had pushed out: Next keeps the answer for Back, and these rows go with it. */
const shownFor = new WeakMap<object, PageView<FeedPage>>();

export function Feed({ view: given }: { view?: Loading<FeedPage> }) {
  const root = useRef<HTMLDivElement>(null);
  const zone = useWorkspaceZone() ?? "UTC";
  const today = useToday(zone);
  const names = useProjectNames();
  const query = useSearchParams();
  // The kit gets what arrived and not the promise: only one component can wait for the same one.
  const arrived = usePageView<FeedPage>(given, { rows: [], projects: [], read: "", more: false });
  const [seen, setSeen] = useState(arrived);
  const [view, setView] = useState(arrived?.error ? null : arrived && (shownFor.get(arrived) ?? arrived));
  const [apart, setApart] = useState<typeof view>(null);
  if (arrived && arrived !== seen) {
    setSeen(arrived);
    const next = arrived.error ? null : readAgain(view, arrived);
    if (next) setView(next);
    setApart(next || arrived.error ? null : arrived);
  }

  useEffect(() => { if (arrived && view && !arrived.error) shownFor.set(arrived, view); }, [arrived, view]);

  const values = readFeedAddress(view?.projects ?? [], query);
  const wanted = view ? JSON.stringify(values) : undefined;
  const read = view ? (JSON.parse(view.read) as FeedValues) : undefined;
  const { reading, failed, retry } = useFeedRead(query.toString(), wanted, view?.read, values.limit !== read?.limit);
  // The rows of before stay until the new ones are read. "Show more" says so itself.
  const searching = reading && filtersOf(wanted!) !== filtersOf(view!.read);
  const isRead = useFeedPlace(root, view ? filtersOf(view.read) : undefined);
  // More came at once than one read holds. Who reads further down keeps the rows, and more are read, until the two meet.
  useEffect(() => {
    if (!apart) return;
    setApart(null);
    if (isRead() && Number(values.limit) < MOST) write({ limit: String(Math.min(MOST, 2 * Number(values.limit))) });
    else setView(apart);
  }, [apart]); // eslint-disable-line react-hooks/exhaustive-deps -- once for each such answer

  const [pressed, setPressed] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const cut = Boolean(view?.more) && read?.limit === String(MOST);
  // The button that was pressed is gone.
  useEffect(() => { if (cut && pressed && document.activeElement === document.body) end.current?.focus({ preventScroll: true }); }, [cut, pressed]);

  const options = { type: optionsOf(TYPES), project: [...(view?.projects ?? []).map((value) => ({ value, label: value, hint: names[value] })), { value: NONE, label: "No project" }], who: optionsOf(WHO) };
  const narrowed = read && isNarrowed(read);
  const whole = view && !view.more && !view.partial.length && !narrowed && !read?.since;
  const toolbar = {
    more: undefined,
    // The kit has a line for a search without any row, and none for one that still shows the rows of before.
    view: <span className="feed-searching" role="status">{searching ? "Searching…" : ""}</span>,
    filters: (Object.keys(FILTERS) as Chosen[]).map((name) => {
      const label = FILTERS[name];
      const value = view ? values[name] : (query.get(name)?.split(",").filter(Boolean) ?? []);
      return { id: name, label, control: <MultiSelect label={label} none="All" options={options[name]} value={value} loading={name === "project" && !view} onValueChange={(next) => write({ [name]: next }, view?.projects)} /> };
    }),
    // The kit counts what it holds. That is everything only here, and not while a source can't be read; else it is how many are shown, "50+" when there are more, and no "of".
    ...(whole ? undefined : { total: undefined, atLeast: Boolean(view?.more) }),
  };

  const wrong = read ? (Object.keys(FILTERS) as Chosen[]).flatMap((name) => notThere({ kind: "filter", label: FILTERS[name], param: feedSpec([])[name], options: options[name] }, read[name]) ?? []) : [];
  const none = !narrowed ? (read?.since ? "Nothing happened in this range" : "No events yet")
    : read.who.join() !== "me" || read.q ? `No events match these filters${wrong.length ? `. ${wrong.join(". ")}.` : ""}`
    : view?.recordedSince ? `No events by you. Dodd records who did something only since ${timeWords({ value: view.recordedSince, now: Date.now(), timeZone: zone, format: "date" })?.text}.`
    : "No events by you. Dodd records who did something only for newer events.";

  const dayName = (day: string) => day === today ? "Today" : day === addDays(today, -1) ? "Yesterday" : timeWords({ value: day, now: Date.now(), timeZone: zone, format: "date" })?.text;

  return (
    <div ref={root} className="dodd-page feed" aria-busy={reading}>
      <ListPage<FeedPage>
        view={(arrived?.error ? arrived : arrived && view) ?? undefined}
        noun={["event", "events"]}
        layout={FEED_LAYOUT}
        fields={fields}
        groups={{ of: (e) => dateInZone(e.at, zone), head: (day) => ({ label: dayName(day), level: 2 }) }}
        row={(event, clock) => <FeedRow key={event.id} event={event} {...clock} />}
        events="/api/feed/events"
        none={none}
        narrowed={narrowed}
        start={narrowed ? (
          <Button onClick={(e) => {
            refuseSecondPress(e.nativeEvent);
            write(CLEAR);
            root.current?.querySelector<HTMLElement>("input[type='search']")?.focus();
          }}>Clear filters</Button>
        ) : undefined}
        pageSize={KEPT}
        toolbar={toolbar}
        notes={() => (
          <>
            {values.since ? <InlineAlert key="since" tone="info" text={RANGES[values.since]} action={<Button variant="quiet" aria-label={`Clear: ${RANGES[values.since]}`} onClick={() => write({ since: "" })}>Clear</Button>} /> : null}
            {failed ? <InlineAlert key="lost" tone="error" text={`${notAnswering()} These are the events from before.`} sources={[{ name: "Feed", reason: "What you chose is read when Dodd answers again" }]} onRetry={retry} /> : null}
          </>
        )}
      />
      {cut ? (
        <div ref={end} tabIndex={-1} className="dodd-focus">
          <InlineAlert tone="info" text={`These are the newest ${view!.rows.length} events. Search or choose a filter to find older ones.`} />
        </div>
      ) : view && (view.more || view.rows.length > PAGE) ? (
        // As many as are shown, and 50 more: new events can have brought it over the limit.
        <ShowMore state={!view.more ? "end" : values.limit !== read?.limit && reading ? "loading" : "idle"} onMore={() => {
          setPressed(true);
          write({ limit: String(Math.min(MOST, (Math.ceil(view.rows.length / PAGE) + 1) * PAGE)) });
        }} />
      ) : null}
    </div>
  );
}
