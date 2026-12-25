"use client";

// The open session (frame 0056): what was said and done in the middle, and beside it where it ran and what it belongs to. Where the window has no
// room for three panes, those details are a fold above the transcript. Styles: app/styles/dodd-sessions.css.

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useContext, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { Disclosure, PanelSection, Tag, Time, Transcript } from "@dodd/ui";
import { LinkedRecords } from "@/components/page/LinkedRecords";
import { ListContext } from "@/components/page/record-context";
import type { RecordKind } from "@/components/page/RecordPanel";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import { formatTokens } from "@/lib/page-format";
import type { RecordView } from "@/lib/pages/record-view";
import type { SessionRecord } from "@/lib/pages/session";
import { drawnEntries, wordsIn } from "@/lib/pages/session-entries";
import { lengthWords, rowOf, WHERE, type ListedSession } from "@/lib/pages/session-fields";
import { formatCost } from "@/lib/pulse-format";

/** From here on the transcript keeps a readable width beside the list and the details. The same number is in dodd-sessions.css. */
const THREE_PANES = "(min-width: 1500px)";
const watch = (changed: () => void) => {
  const media = window.matchMedia(THREE_PANES);
  media.addEventListener("change", changed);
  return () => media.removeEventListener("change", changed);
};

const TOOL = { claude: "Claude Code", codex: "Codex" };

/** The state at the end of a row and in the header of the open session. */
export const sessionStatus = ({ live, outcome }: Pick<SessionRecord, "live" | "outcome">) =>
  live ? { kind: "running", label: "Working now" } as const : outcome ? { kind: outcome, label: outcome === "done" ? "Done" : "Failed" } as const : undefined;

function Facts({ session }: { session: RecordView<SessionRecord> }) {
  const timeZone = useWorkspaceZone() ?? "UTC";
  const { rows } = useContext(ListContext);
  // The search counts the time after the first look at a session, and the list is read again until it is there.
  const length = rowOf(rows as ListedSession[], session.id)?.activeMs ?? session.activeMs;
  const { where, tool, folder } = session;
  const facts: [string, ReactNode][] = [
    ["Where it ran", [WHERE[where], where === "t3" || where === "job" ? TOOL[tool] : null, folder].filter(Boolean).join(" · ")],
    ["Model", session.model],
    ["Start", session.startedAt && <Time value={session.startedAt} now={session.asOf} timeZone={timeZone} format="clock" />],
    ["Length", lengthWords(length)],
    ["Tokens", session.tokens && formatTokens(session.tokens)],
    ["Cost", session.cost !== null && formatCost(session.cost)],
  ];
  return (
    <dl className="dodd-linked dodd-session-facts">
      {facts.map(([what, value]) => (value ? <div key={what}><dt>{what}</dt><dd>{value}</dd></div> : null))}
    </dl>
  );
}

function Links({ session: { project, task, mission, roadmaps, parent, log }, href, level }: { session: SessionRecord; href: (session: string) => string; level: 2 | 3 }) {
  return (
    <LinkedRecords
      level={level}
      links={[
        { what: "Project", label: project ?? "", href: project && `/projects/${encodeURIComponent(project)}` },
        { what: "Task", label: task?.key ?? "", href: task && `/tasks?task=${encodeURIComponent(task.id)}` },
        { what: "Mission", label: mission?.title ?? "", href: mission && `/missions/${encodeURIComponent(mission.slug)}` },
        ...roadmaps.map(({ slug, title }) => ({ what: "Roadmap", label: title, href: `/roadmaps/${encodeURIComponent(slug)}` })),
        { what: "Parent session", label: parent?.title ?? "", href: parent && href(parent.id) },
        { what: "Session log", label: "Open in the Library", href: log && `/library?item=${encodeURIComponent(log)}` },
      ]}
    />
  );
}

function Session({ session, level }: { session: RecordView<SessionRecord>; level: 2 | 3 }) {
  const path = usePathname();
  const query = useSearchParams();
  const timeZone = useWorkspaceZone() ?? "UTC";
  const panes = useSyncExternalStore(watch, () => window.matchMedia(THREE_PANES).matches, () => false);
  /** Another session in the same list. */
  const href = useMemo(() => (id: string) => {
    const q = new URLSearchParams(query);
    q.set("session", id);
    return `${path}?${q}`;
  }, [path, query]);
  const { entries: read, asOf } = session;
  const entries = useMemo(() => drawnEntries(read, { timeZone, now: asOf, href }), [read, timeZone, asOf, href]);
  // What the list is searched for is marked here, too, until something else is typed here.
  const q = query.get("q")?.trim() ?? "";
  const [typed, setTyped] = useState<{ under: string; words: string } | null>(null);
  const words = useMemo(() => wordsIn(read, q), [read, q]);

  const links = <Links session={session} href={href} level={level} />;
  return (
    <>
      {panes ? null : (
        <div className="dodd-panel-section dodd-session-fold">
          <Disclosure label="Session details" variant="box"><Facts session={session} />{links}</Disclosure>
        </div>
      )}
      <div className="dodd-session-transcript">
        <Transcript
          key={session.id} label={`Transcript of ${session.title}`} entries={entries} live={session.live} link={Link}
          query={typed?.under === q ? typed.words : words} onQueryChange={(next) => setTyped({ under: q, words: next })}
        />
      </div>
      {panes ? (
        <div className="dodd-session-details">
          <PanelSection title="Session details" level={level}><Facts session={session} /></PanelSection>
          {links}
        </div>
      ) : null}
    </>
  );
}

export const SESSION: RecordKind<SessionRecord, ListedSession> = {
  noun: "session",
  param: "session",
  idIsNoName: true,
  from: "/api/sessions/record",
  all: { href: "/sessions", label: "All sessions" },
  words: {
    missing: "This session has no transcript on this computer. It may have run on another one, or the transcript was deleted: Claude Code deletes them after 30 days, unless its settings say otherwise.",
    gone: "The transcript of this session is not there any more. What you see is from before.",
  },
  of: (row) => row.id,
  known: (row) => ({ title: row.title, status: sessionStatus(row) }),
  header: (session) => ({ title: session.title, status: sessionStatus(session), facts: [<Tag key="where" label={session.parent ? "Subagent" : WHERE[session.where]} kind="kind" />] }),
  sections: (session, { level }) => <Session session={session} level={level} />,
};
