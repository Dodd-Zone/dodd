"use client";

// The Feed (frame 0057): what changed, newest first, and who did it. It opens nothing by itself and writes nothing.
// The list is the page kit's. Unlike the other lists the server filters and limits this one, so this file reads again when the address
// changes, shows "of M" only where M is known, and has the Show more that raises `limit`.
// Pinned by scripts/feed-page.selftest.ts and e2e/specs/33-feed.spec.mjs.

import { useSearchParams } from "next/navigation";
import { useRef, useState, type CSSProperties } from "react";
import { addDays } from "@dodd/tasks/derive";
import { Button, InlineAlert, MultiSelect, refuseSecondPress, ShowMore, timeWords } from "@dodd/ui";
import { ListPage } from "@/components/page/ListPage";
import { usePageView, type Loading } from "@/components/page/use-page-view";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import { NONE, writeFilters } from "@/lib/filter-params";
import type { FeedPage } from "@/lib/pages/feed";
import { feedSpec, isNarrowed, MOST, PAGE, RANGES, readFeedAddress, TYPES, WHO, type FeedValues } from "@/lib/pages/feed-words";
import type { ListField } from "@/lib/pages/list-spec";
import { dateInZone } from "@/lib/zone-time";
import { FEED_LAYOUT, FeedRow } from "./FeedRow";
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

export function Feed({ view: given }: { view?: Loading<FeedPage> }) {
  const root = useRef<HTMLDivElement>(null);
  const zone = useWorkspaceZone() ?? "UTC";
  const query = useSearchParams();
  // The kit gets what arrived and not the promise: only one component can wait for the same one.
  const arrived = usePageView<FeedPage>(given, { rows: [], projects: [], read: "", more: false });
  const [view, setView] = useState(arrived?.error ? null : arrived);
  if (arrived && !arrived.error && arrived !== view) setView(arrived);

  const values = readFeedAddress(view?.projects ?? [], query);
  const wanted = view ? JSON.stringify(values) : undefined;
  const read = view ? (JSON.parse(view.read) as FeedValues) : undefined;
  const { reading, failed, retry } = useFeedRead(wanted, view?.read, values.limit !== read?.limit);
  useFeedPlace(root, wanted);

  const options = { type: optionsOf(TYPES), project: [...(view?.projects ?? []).map((value) => ({ value, label: value })), { value: NONE, label: "No project" }], who: optionsOf(WHO) };
  const narrowed = read && isNarrowed(read);
  const whole = view && !view.more && !narrowed && !read?.since;
  const toolbar = {
    more: undefined,
    filters: (Object.keys(FILTERS) as Chosen[]).map((name) => {
      const label = FILTERS[name];
      const value = view ? values[name] : (query.get(name)?.split(",").filter(Boolean) ?? []);
      const says = value.length ? { label } : { "aria-label": `${label}: All`, placeholder: "All", style: { "--filter-name": JSON.stringify(`${label}: `) } as CSSProperties };
      return { id: name, label, control: <MultiSelect {...says} options={options[name]} value={value} loading={name === "project" && !view} onValueChange={(next) => write({ [name]: next }, view?.projects)} /> };
    }),
    // The kit counts what it holds. That is everything only here; else a screen reader hears how many are shown, and no "of".
    ...(whole ? undefined : { total: undefined }),
  };

  const none = !narrowed ? (read?.since ? "Nothing happened in this range" : "No events yet")
    : read.who.join() !== "me" ? "No events match these filters"
    : view?.recordedSince ? `Dodd records who did something since ${timeWords({ value: view.recordedSince, now: Date.now(), timeZone: zone, format: "date" })?.text}.`
    : "Dodd records who did something only for newer events.";

  const today = dateInZone(Date.now(), zone);
  const dayName = (day: string) => day === today ? "Today" : day === addDays(today, -1) ? "Yesterday" : timeWords({ value: day, now: Date.now(), timeZone: zone, format: "date" })?.text;

  return (
    <div ref={root} className="dodd-page feed" data-whole={whole || undefined} aria-busy={reading}>
      <ListPage<FeedPage>
        view={arrived ?? undefined}
        noun={["event", "events"]}
        layout={FEED_LAYOUT}
        fields={fields}
        groups={{ of: (e) => dateInZone(e.at, zone), head: (day) => ({ label: dayName(day), level: 2 }) }}
        row={(event, { timeZone }) => <FeedRow key={event.id} event={event} timeZone={timeZone} />}
        events="/api/feed/events"
        none={none}
        pageSize={MOST}
        toolbar={toolbar}
        notes={() => (
          <>
            {values.since ? <InlineAlert key="since" tone="info" text={RANGES[values.since]} action={<Button variant="quiet" aria-label={`Clear: ${RANGES[values.since]}`} onClick={() => write({ since: "" })}>Clear</Button>} /> : null}
            {failed ? <InlineAlert key="lost" tone="error" text="The dashboard does not answer. These are the events from before." sources={[{ name: "Feed", reason: "What you chose is read when the dashboard answers again" }]} onRetry={retry} /> : null}
          </>
        )}
      />
      {narrowed && !view?.rows.length ? (
        <Button className="feed-clear" onClick={(e) => {
          refuseSecondPress(e.nativeEvent);
          write(CLEAR);
          root.current?.querySelector<HTMLElement>("input[type='search']")?.focus();
        }}>Clear filters</Button>
      ) : null}
      {view?.more && read?.limit === String(MOST) ? (
        <InlineAlert tone="info" text={`These are the newest ${MOST} events. Search or choose a filter to find older ones.`} />
      ) : view && (view.more || view.rows.length > PAGE) ? (
        <ShowMore state={!view.more ? "end" : values.limit !== read?.limit && reading ? "loading" : "idle"} onMore={() => write({ limit: String(Number(values.limit) + PAGE) })} />
      ) : null}
    </div>
  );
}
