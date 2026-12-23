"use client";

// Providers (System): which agent tools Dodd reads, and from which homes. It only reads, so a row is no link yet.
// Pinned by scripts/providers-homes.selftest.ts and e2e/specs/35-providers-list.spec.mjs.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition, type RefObject } from "react";
import { InlineAlert, Row, Tag, TextLink, Time, timeWords, type RowLayout, type StatusName } from "@dodd/ui";
import { GroupedLoading } from "@/components/page/GroupedLoading";
import { ListPage } from "@/components/page/ListPage";
import { usePageRefresh } from "@/components/page/use-page-refresh";
import { usePageView, type Loading } from "@/components/page/use-page-view";
import { PageHeading } from "@/components/ui/PageFrame";
import type { ListedHome, ProvidersPage } from "@/lib/pages/providers";
import { counted } from "@/lib/pages/words";
import { SESSION_AGENTS, type SessionAgentId } from "@/lib/session-agents";

const BLANK: ProvidersPage = { rows: [], skipped: {}, settingsUnread: false };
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
  const router = useRouter();
  const [retrying, start] = useTransition();
  const why = (Object.keys(SKIPPED) as (keyof typeof SKIPPED)[]).flatMap((reason) => (skipped[reason] ? [SKIPPED[reason](skipped[reason])] : []));
  const total = Object.values(skipped).reduce((sum, n) => sum + n, 0);
  const alert = { tone: "warning", retrying, onRetry: () => start(() => router.refresh()), focusAfter } as const;
  return (
    <>
      {settingsUnread ? <InlineAlert key="unread" {...alert} text=".dodd/machine.yaml can't be read. Further homes are missing from this list, and their sessions from Sessions. Correct the file, then retry." /> : null}
      {total ? <InlineAlert key="skipped" {...alert} text={`${counted(total, "entry", "entries")} for further homes ${total === 1 ? "was" : "were"} skipped and ${total === 1 ? "is" : "are"} not in this list: ${why.join(", ")}. Correct agentHomes in .dodd/machine.yaml, then retry.`} /> : null}
    </>
  );
}

const sessionsFound = (n: number | null) => (n === null ? "–" : `${n.toLocaleString("en-US")} ${n === 1 ? "session" : "sessions"}`);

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
          row={(home, clock) => (
            <Row
              key={home.id} className="home-row" lead={home.name} title={home.folder} status={STATE[home.state]}
              meta={[
                <Tag key="reads" label="Sessions" />,
                sessionsFound(home.sessions),
                home.sessions === 0 ? "never" : <Time key="last" value={home.last} {...clock} format="ago" exact="row" />,
              ]}
            />
          )}
        />
      ) : (
        <GroupedLoading noun={NOUN} layout={LAYOUT} toolbar={TOOLBAR} groups={SESSION_AGENTS.map(({ id, label }) => ({ id, label, rows: expected[id] ?? 1 }))} />
      )}
      <p className="homes-end"><TextLink as={Link} href="/sessions" kind="more" label="Open Sessions" /></p>
    </>
  );
}
