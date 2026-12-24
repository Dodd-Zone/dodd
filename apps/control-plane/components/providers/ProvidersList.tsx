"use client";

// Providers (System): which agent tools Dodd reads, from which homes, and what they got lately. It only reads, so a row is no link yet.
// Pinned by scripts/providers-homes.selftest.ts and e2e/specs/35-providers-list.spec.mjs.

import Link from "next/link";
import { useRef, useState, type ReactNode, type RefObject } from "react";
import { EmptyState, Icon, InlineAlert, Row, RowList, SectionHeader, Tag, TextLink, Time, timeWords, type RowLayout, type StatusName } from "@dodd/ui";
import { GroupedLoading } from "@/components/page/GroupedLoading";
import { ListPage, type RowClock } from "@/components/page/ListPage";
import { usePageRefresh } from "@/components/page/use-page-refresh";
import { useRefresh } from "@/components/page/use-refresh";
import { usePageView, type Loading } from "@/components/page/use-page-view";
import { PageHeading } from "@/components/ui/PageFrame";
import type { ListedHome, ProvidersPage, RecentRead } from "@/lib/pages/providers";
import { counted } from "@/lib/pages/words";
import { SESSION_AGENTS, type SessionAgentId } from "@/lib/session-agents";

const BLANK: ProvidersPage = { rows: [], recent: [], skipped: {}, settingsUnread: false };
const NOUN = ["home", "homes"] as const;
/** The widths hold what usually stands in them, so the columns are in line over all groups. */
const LAYOUT: RowLayout = { lead: 120, cells: [72, { width: 120, end: true }, { width: 104, end: true }], status: 160, statusFirst: true };
const STATE: Record<ListedHome["state"], { kind: StatusName; label: string }> = {
  readable: { kind: "healthy", label: "Readable" },
  missing: { kind: "attention", label: "Folder missing" },
  noSessionFolder: { kind: "attention", label: "Not a session folder" },
  unreadable: { kind: "attention", label: "Can't be read" },
  unused: { kind: "off", label: "Not used here" },
  reading: { kind: "running", label: "Checking" },
};
/** What to do about it. */
const TODO: Partial<Record<ListedHome["state"], string>> = {
  missing: "Nothing is there. Use the tool with this home once, or correct its folder",
  noSessionFolder: "It has no folder for sessions. Use the tool with this home once, or correct its folder",
  unreadable: "Dodd can't open it. Check the folder, then load the page again",
};
const RECENT: RowLayout = { lead: 16, cells: [{ width: 112, end: true }] };
const TOOLBAR = { view: <p key="about" className="homes-about">Saved on this computer only. Each home must hold the tool&apos;s session folder.</p> };

/** Beside the title: when the homes were looked at. */
function HomesChecked({ at }: { at?: string }) {
  const { now } = usePageRefresh(at);
  const words = at && timeWords({ value: at, now, timeZone: "UTC", format: "ago" });
  return words ? `Homes checked ${words.text}` : "\u00a0";
}

const SKIPPED: Record<keyof ProvidersPage["skipped"], (n: number) => string> = {
  notAbsolute: (n) => (n === 1 ? "1 is not an absolute path" : `${n} are not absolute paths`),
  repeated: (n) => (n === 1 ? "1 repeats an earlier home" : `${n} repeat an earlier home`),
  overLimit: (n) => `${n} ${n === 1 ? "is" : "are"} past the limit of 10 further homes`,
  noList: (n) => (n === 1 ? "1 is not a list of folders" : `${n} are not lists of folders`),
};

/** What is wrong in the owner's private file. */
function SettingsAlerts({ skipped, settingsUnread, focusAfter }: Pick<ProvidersPage, "skipped" | "settingsUnread"> & { focusAfter: RefObject<HTMLElement | null> }) {
  const [retrying, refresh] = useRefresh();
  const why = (Object.keys(SKIPPED) as (keyof typeof SKIPPED)[]).flatMap((reason) => (skipped[reason] ? [SKIPPED[reason](skipped[reason])] : []));
  const total = Object.values(skipped).reduce((sum, n) => sum + n, 0);
  const alert = { tone: "warning", retrying, onRetry: refresh, focusAfter } as const;
  return (
    <>
      {settingsUnread ? <InlineAlert key="unread" {...alert} text="The settings of this computer can't be read. Further homes are missing from this list, and their sessions from Sessions. Correct the file, then retry." sources={[{ name: ".dodd/machine.yaml", reason: "The further homes stand in it under agentHomes" }]} /> : null}
      {total ? <InlineAlert key="skipped" {...alert} text={`${counted(total, "entry", "entries")} for further homes ${total === 1 ? "was" : "were"} skipped and ${total === 1 ? "is" : "are"} not in this list: ${why.join(", ")}. Correct the list, then retry.`} sources={[{ name: ".dodd/machine.yaml", reason: "The list is agentHomes in this file" }]} /> : null}
    </>
  );
}

/** Nothing where it is not known: the state says why. */
const sessionsFound = (n: number | null, kind = "") => (n === null ? null : `${n.toLocaleString("en-US")} ${kind}${n === 1 ? "session" : "sessions"}`);

const said = ({ kind, count }: RecentRead) =>
  kind === "unreadable" ? "Can't be read" : kind === "undated" ? `${sessionsFound(count)} with no known start` : sessionsFound(count, "new ");

/** The heading stands by itself while the homes are not there, so that the way to Sessions always is. */
const RecentSection = ({ children }: { children?: ReactNode }) => (
  <section className="homes-recent" aria-label="Recently read">
    <SectionHeader title="Recently read" level={2} action={<TextLink as={Link} href="/sessions" kind="more" label="Open Sessions" />} />
    {children}
  </section>
);

/** The lower half: on which days which home got new sessions. A home that can't be read says so here, too. */
function RecentlyRead({ page: { rows, recent }, clock: { now, timeZone } }: { page: ProvidersPage; clock: RowClock }) {
  return (
    <RecentSection>
      {recent.length ? (
        <RowList label="Recently read" layout={RECENT}>
          {recent.map((read) => (
            <Row
              key={read.id} className="recent-row" title={read.name}
              lead={<span data-kind={read.kind}><Icon name={read.kind === "new" ? "check" : "alert-triangle"} /></span>}
              tags={<><span className="recent-tool">{SESSION_AGENTS.find((a) => a.id === read.agent)!.label}</span><span className="recent-said">{said(read)}</span></>}
              meta={[read.at ? <Time key="at" value={read.at} now={Math.max(now, read.at)} timeZone={timeZone} format="ago" exact="row" /> : null]}
            />
          ))}
        </RowList>
      ) : <EmptyState text={rows.some((home) => home.state === "reading") ? "Checking the homes" : "No new sessions found"} />}
    </RecentSection>
  );
}

/** `expected`: how many rows each tool will have, for the first load. */
export function ProvidersList({ view, expected = {} }: { view?: Loading<ProvidersPage>; expected?: Partial<Record<SessionAgentId, number>> }) {
  const first = useRef<HTMLElement>(null);
  // The view is waited for here alone and goes on to the list as it is: a promise that is there already tells only the first who asks.
  const start = usePageView(view, BLANK);
  // A home that is slow to answer comes in a later view. If that one does not arrive, the list stays and says so.
  const [from, setFrom] = useState(start);
  const [latest, setLatest] = useState(start);
  const next = usePageView(latest?.later, BLANK);
  if (start !== from) {
    setFrom(start);
    setLatest(start);
  } else if (next && next !== latest) setLatest(next);
  const arrived = start && latest;
  // Only the first load has no rows: a refresh keeps the list, with its folds. One that fails did not check the homes.
  const [ready, setReady] = useState(Boolean(arrived));
  const [checked, setChecked] = useState<string>();
  if (arrived && !ready) setReady(true);
  if (arrived && !arrived.error && arrived.asOf !== checked) setChecked(arrived.asOf);
  return (
    <>
      <PageHeading title="System" sub={<HomesChecked key="checked" at={checked} />} />
      {ready ? (
        <ListPage<ProvidersPage>
          view={arrived ?? undefined}
          noun={NOUN}
          layout={LAYOUT}
          fields={{}}
          toolbar={TOOLBAR}
          groups={{
            of: (home) => home.agent,
            head: (id, _, found) => ({ label: SESSION_AGENTS.find((a) => a.id === id)?.label, count: found.length, level: 2, ref: id === SESSION_AGENTS[0]!.id ? first : undefined }),
          }}
          notes={(read) => <SettingsAlerts skipped={read.skipped} settingsUnread={read.settingsUnread} focusAfter={first} />}
          after={(read, clock) => <RecentlyRead page={read} clock={clock} />}
          row={(home, clock) => (
            <Row
              key={home.id} className="home-row" lead={home.name} title={home.folder} note={TODO[home.state]} status={STATE[home.state]}
              meta={[
                <Tag key="reads" label="Sessions" />,
                sessionsFound(home.sessions),
                home.sessions === 0 ? "never" : home.last === null ? null : <Time key="last" value={home.last} {...clock} format="ago" exact="row" />,
              ]}
            />
          )}
        />
      ) : (
        <GroupedLoading noun={NOUN} layout={LAYOUT} toolbar={TOOLBAR} groups={SESSION_AGENTS.map(({ id, label }) => ({ id, label, rows: expected[id] ?? 1 }))} />
      )}
      {/* Once the homes were read, the list draws the section with its lines, and keeps it through a refresh that fails. */}
      {checked ? null : <RecentSection />}
    </>
  );
}
