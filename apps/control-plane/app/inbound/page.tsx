// Inbound (/inbound), drawn around source tabs (frame 0159, owner decision Q93): one tab per installed source with its
// count and how fresh the source is, the source's own filters, Archived, a banner for records that came back, a line
// for a source that failed or is partial, and the register with the record beside it. There is no "All" tab: merging
// every source into one list is what made per-source columns and grouping impossible. The product records no read
// state and no content digest, so none is drawn (Q93).
//
// Server-rendered. This page's whole content IS the feed, so blocking on it is legitimate here in a way it was not in
// the root layout (where a nav badge was making every page wait on a `gh` subprocess).

import { Stack } from "@/components/primitives/layout";
import { getInbound } from "@/lib/data/server";
import { InboundBoard } from "@/components/inbound/InboundBoard";
import { SourceSwitch } from "@/components/inbound/SourceSwitch";
import { findTab, type SourceTab } from "@/components/inbound/sources";
import { countLabel, listedOnPage, type InboundFeed } from "@/lib/data/inbound";
import { SourceDetail } from "@/components/inbound/SourceDetail";
import { plainProblem, type PlainProblem } from "@/lib/format/plain-problem";
import { describeFreshness } from "@/lib/format/freshness";
import { PageHeading } from "@/components/ui/PageFrame";
import { EmptyBlock, ErrorBlock } from "@/components/ui/StateBlocks";
import { Icon } from "@/components/ui/Icon";
import { pageMeta } from "@/lib/page-titles";
import { packPageOfSource } from "@/lib/data/packs";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

// GitHub leads when it is installed and has records, because it is the only source whose rows
// are unambiguously waiting on the user; otherwise the first source with records, so the first
// view is not an error while records wait in another tab (design review N9); then GitHub, then
// the first registered source. Addressable via ?tab= so a source is linkable.
const PREFERRED_TAB = "github";

function defaultTab(feed: InboundFeed, tabs: SourceTab[]): SourceTab | undefined {
  const hasRows = (t: SourceTab | undefined) => Boolean(t && feed.sources[t.id]?.rows.some((r) => !r.archived));
  const preferred = findTab(tabs, PREFERRED_TAB);
  if (hasRows(preferred)) return preferred;
  return tabs.find(hasRows) ?? preferred ?? tabs[0];
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export default async function InboundPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const one = (k: string) => {
    const v = params[k];
    return Array.isArray(v) ? v[0] : v;
  };

  const filter = one("filter") || "";

  // A source a pack page lists is never an Inbound tab: an old address such as /inbound?tab=worktrees
  // opens that page with its filter, instead of falling back to the default tab.
  const asked = one("tab");
  const hosted = asked ? packPageOfSource(asked) : null;
  if (asked && hosted) {
    const query = new URLSearchParams({ tab: asked });
    if (filter) query.set("filter", filter);
    redirect(`${hosted.href}?${query}`);
  }

  let feed: InboundFeed | null = null;
  let error: string | null = null;
  try {
    feed = await getInbound();
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  const tabs = feed?.tabs ?? [];
  const tab: SourceTab | undefined = findTab(tabs, one("tab")) ?? (feed ? defaultTab(feed, tabs) : undefined);
  const note = feed && tab ? freshnessNote(feed, tab.id) : null;
  // The open source's own failure is shown in full in place of its register; a problem
  // with any source (open or not) is one line under the toolbar.
  const failed = note?.tone === "danger";
  // A source that failed part-way still shows what it returned, under a warning that says so.
  const partial = failed && Boolean(feed && tab && feed.sources[tab.id]?.rows.length);
  const failure = feed && tab && failed ? sourceFailure(feed, tab) : { lead: "" };
  const lines = feed ? problemLines(feed, tabs, tab?.id) : [];
  // An unknown tab still opens the default (saved links stay valid), but says so rather than passing for the asked one.
  // A source that a module page outside any pack lists is installed, but no dashboard page shows it.
  if (asked && tab && tab.id !== asked) {
    const name = `“${asked.slice(0, 60)}”`;
    lines.unshift({ tone: "warn", text: listedOnPage(asked) ? `The source ${name} is listed by a module page that is not part of a pack, so no page shows it; showing ${tab.label}.` : `No installed source is called ${name}; showing ${tab.label}.` });
  }

  // The heading's one line: what is waiting, across every source.
  const live = feed ? tabs.flatMap((s) => feed.sources[s.id]?.rows ?? []).filter((r) => !r.archived) : [];
  const decisions = live.filter((r) => r.decision).length;
  const returned = live.filter((r) => r.returned).length;
  const sub = feed
    ? [plural(live.length, "active record", "active records"), decisions ? plural(decisions, "owner decision", "owner decisions") : "", returned ? `${returned} returned` : ""].filter(Boolean).join(" · ")
    : "External records, by source";

  return (
    <Stack gap={4} className="jv-page ib-page">
      <PageHeading title="Inbound" sub={sub} />

      {/* With no source open there is no switch to hang the line under, so it stands alone. */}
      {feed && !tab && lines.length > 0 && <ProblemLine lines={lines} />}

      {error ? (
        <ErrorBlock title="Inbound feed unavailable" source="Inbound feed">
          {error}
        </ErrorBlock>
      ) : feed && !tab ? (
        <EmptyBlock title="No Inbound sources are installed">
          A module adds one by declaring it under contributes.inbound in its dodd.module.yaml.
        </EmptyBlock>
      ) : (
        feed &&
        tab && (
          <>
            <SourceSwitch
              current={tab.id}
              tone={note?.tone === "warn" ? "warn" : undefined}
              // The same visibleCount() the nav badge sums (issue #6), as text: a failed source says so instead of 0.
              tabs={tabs.map((s) => ({ id: s.id, label: s.label, count: countLabel(feed.sources[s.id]) }))}
            >
              {note && !failed ? <span title={note.title}>{tab.label} · {note.text.charAt(0).toUpperCase() + note.text.slice(1)}</span> : null}
            </SourceSwitch>

            {lines.length > 0 && <ProblemLine lines={lines} />}

            {failed && note && !partial ? (
              <ErrorBlock title={`${tab.label} could not be read`} source={tab.label}>
                {failure.lead}
                <SourceDetail detail={failure.detail} />
              </ErrorBlock>
            ) : (
              <>
                {partial && note ? (
                  <div className="ib-partial">
                    <ProblemLine lines={[{ tone: "warn", text: `${tab.label} could not be read in full: ${failure.lead.replace(/\.$/, "")}. Below are the records it returned.` }]} />
                    <SourceDetail detail={failure.detail} />
                  </div>
                ) : null}
                <InboundBoard key={tab.id} tab={tab} rows={feed.sources[tab.id]?.rows ?? []} filter={filter} />
              </>
            )}
          </>
        )
      )}
    </Stack>
  );
}

/** The plain sentences in one line; the raw text behind them (a tool's or a validator's own words) in one Details fold under it. */
function ProblemLine({ lines }: { lines: Note[] }) {
  const detail = lines.map((l) => l.detail).filter(Boolean).join("\n\n");
  return (
    <div className="ib-problems">
      <p className="ib-line" role="status" data-tone={lines.some((l) => l.tone === "danger") ? "danger" : "warn"}>
        <Icon name="warning" size={14} />
        <span>{lines.map((l) => l.text).join(" ")}</span>
      </p>
      <SourceDetail detail={detail} />
    </div>
  );
}

interface Note { text: string; tone: "muted" | "warn" | "danger"; title?: string; detail?: string }

const noStop = (s: string) => s.replace(/[.!?]$/, "");

/** A failed source's plain sentence and its raw text. A provider that gives its own `detail` already wrote a plain
 *  `error`; otherwise the error may be a tool's words, so it is split here (design review S3). */
function sourceFailure(feed: InboundFeed, tab: SourceTab): PlainProblem {
  const src = feed.sources[tab.id];
  const error = src?.error ?? "";
  if (src?.detail) return { lead: error, detail: src.detail };
  return plainProblem(error, `${tab.label} returned an error.`);
}

/** Where a source's rows came from and when. Each source is cached independently, so this is per source. */
function freshnessNote(feed: InboundFeed, id: string): Note | null {
  const src = feed.sources[id];
  if (!src) return null;
  if (src.error) return { text: src.error, tone: "danger" };
  // A fetcher's own status (off / failed) says more than the generic hint.
  if (src.hint && !src.rows.length && !src.fetchStatus) return { text: src.hint, tone: "warn" };
  const line = describeFreshness(src);
  if (!line) return null;
  return { text: line.text, tone: line.tone, title: src.fetchedAt ? new Date(src.fetchedAt).toLocaleString() : undefined };
}

/** One sentence per other source that failed or is partial ("Jira could not be read: ... Slack is not up to date: ..."), and per
 *  source that did not load at all. The open source is excluded: its freshness line (or its error block) says it. */
function problemLines(feed: InboundFeed, tabs: SourceTab[], skip?: string): Note[] {
  const out: Note[] = [];
  for (const s of tabs) {
    if (s.id === skip) continue;
    const n = freshnessNote(feed, s.id);
    if (!n || n.tone === "muted") continue;
    if (n.tone === "danger") {
      const f = sourceFailure(feed, s);
      out.push({ tone: "danger", text: `${s.label} could not be read: ${noStop(f.lead)}.`, detail: f.detail });
    } else out.push({ tone: n.tone, text: `${s.label} is not up to date: ${n.text}.` });
  }
  for (const p of feed.problems) {
    const f = plainProblem(p, "A module's Inbound declaration is not loaded.");
    out.push({ tone: "danger", text: `${noStop(f.lead)}.`, detail: f.detail });
  }
  return out;
}

export const metadata = pageMeta("/inbound");
