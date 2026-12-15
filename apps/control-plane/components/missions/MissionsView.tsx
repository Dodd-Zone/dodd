"use client";

// Missions: the register (frame 0158) in the R4 RegisterSplit, with the mission inspector (0103/0105)
// beside it at 1241px and up (the first row by default), a sheet at 761-1240px, a detail page on a
// phone. The map was dropped in v0.53 (Q92). One toolbar row: a filter, a status switch (Active by
// default) and a project filter; the three groups (missions, Dodd itself, investigations) follow.
// "Open ground" (what needs you and belongs to no mission) closes the list on the Active view as
// labelled rows, so nothing that needs you is hidden.

import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";
import { Icon } from "@/components/ui/Icon";
import { CompactFilters } from "@/components/ui/CompactFilters";
import { InvestigationInspector, MissionInspector } from "@/components/missions/MissionInspector";
import { INV_PREFIX, MissionRegister, rowId } from "@/components/missions/MissionRegister";
import { RegisterSplit, useSplitMode } from "@/components/register/RegisterSplit";
import { PageHeading, PageTabs } from "@/components/ui/PageFrame";
import { EmptyBlock } from "@/components/ui/StateBlocks";
import { StatusTag } from "@/components/ui/StatusTag";
import type { MissionInspect } from "@/lib/mission-checkpoints";
import { keepCards as keep, showOpenGround } from "@/lib/missions-filter";
import { DueBadge } from "@/components/ui/Badges";
import type { MissionCard, MissionFlag, MissionsData } from "@/lib/data/missions";
import { INVESTIGATIONS_PATH } from "@/lib/investigation-routes";
import { RecordTitle } from "@/components/shell/RecordTitle";

const STATUSES = [
  { id: "active", label: "Active" },
  { id: "draft", label: "Draft" },
  { id: "on-hold", label: "On hold" },
  { id: "complete", label: "Complete" },
] as const;

const SEVERITY: Record<MissionFlag["severity"], { tone: "blocked" | "waiting" | "todo"; word: string }> = {
  critical: { tone: "blocked", word: "Critical" },
  attention: { tone: "waiting", word: "Needs you" },
  notice: { tone: "todo", word: "Notice" },
};

/** Open ground as register rows: each needs-you item and open task with its key and title, not a bare number. */
function OpenGround({ ground, today }: { ground: MissionsData["openGround"]; today: string }) {
  return (
    <section className="mr-region mr-ground" aria-labelledby="mr-ground-h">
      <h2 className="region-title" id="mr-ground-h">
        Open ground <small>not in any mission or initiative</small>
      </h2>
      <ul className="og-list">
        {ground.flags.map((f) => (
          <li key={`f${f.rank}`}>
            <Link className="og-row" href={f.href}>
              <span className="og-key">#{f.rank}</span>
              <span className="og-title">{f.title}</span>
              <StatusTag tone={SEVERITY[f.severity].tone}>{SEVERITY[f.severity].word}</StatusTag>
            </Link>
          </li>
        ))}
        {ground.tasks.map((t) => (
          <li key={t.id}>
            <Link className="og-row" href={`/tasks?task=${encodeURIComponent(t.id)}`} data-late={t.late || undefined}>
              <span className="og-key">{t.id}</span>
              <span className="og-title">{t.title}</span>
              <span className="og-facts">
                {t.owner === "ai" ? "agent" : "yours"} · {t.status} <DueBadge due={t.due} today={today} compact />
              </span>
            </Link>
          </li>
        ))}
        {ground.moreTasks ? (
          <li>
            <Link className="og-row og-more" href="/tasks">
              {ground.moreTasks} more tasks in Tasks
            </Link>
          </li>
        ) : null}
      </ul>
    </section>
  );
}

function Region({ id, title, note, children }: { id: string; title: string; note: ReactNode; children: ReactNode }) {
  return (
    <section className="mr-region" aria-labelledby={id}>
      <h2 className="region-title" id={id}>
        {title} <small>{note}</small>
      </h2>
      {children}
    </section>
  );
}

/** The inspector for a register id: `inv:<slug>` is an investigation (its workbench link), any other id a
 *  mission or initiative by slug (a deep link to one that does not exist says so). */
export function inspectorFor(id: string, data: MissionsData, inspects: Record<string, MissionInspect>, unreadableRoadmaps: number): ReactNode {
  if (id.startsWith(INV_PREFIX)) {
    const slug = id.slice(INV_PREFIX.length);
    const inv = data.investigations.find((m) => m.slug === slug);
    if (inv) return <InvestigationInspector card={inv} />;
  }
  return <MissionInspector inspect={inspects[id] ?? { slug: id, card: null, checkpoints: [], unreadableRoadmaps }} closeHref="/missions" />;
}

/** `today` is the server's date (the one `late` was worked out with), so the first client render matches. */
export function MissionsView({ data, tasksUnreadable, inspects, unreadableRoadmaps, today }: { data: MissionsData; tasksUnreadable: boolean; inspects: Record<string, MissionInspect>; unreadableRoadmaps: number; today: string }) {
  const [status, setStatus] = useState<string>("active");
  const phone = useSplitMode() === "page";
  const [query, setQuery] = useState("");
  const [project, setProject] = useState("");

  const all = useMemo(() => [...data.missions, ...data.initiatives, ...data.investigations], [data.missions, data.initiatives, data.investigations]);
  const counts = useMemo(() => Object.fromEntries(STATUSES.map((s) => [s.id, all.filter((m) => m.status === s.id).length])), [all]);
  const q = query.trim().toLowerCase();
  const projects = useMemo(() => [...new Set(all.map((m) => m.project).filter((k): k is string => !!k))].sort(), [all]);
  const needing = all.filter((m) => m.flags.length > 0).length;
  const initiatives = data.initiatives.filter((m) => m.kind === "initiative").length;
  const showGround = showOpenGround(data, status, q, project);

  const missions = keep(data.missions, status, q, project);
  const metas = keep(data.initiatives, status, q, project);
  const invs = keep(data.investigations, status, q, project);
  const ids = [...missions, ...metas, ...invs].map(rowId);
  const filtered = !!(q || project);
  // The empty view's action: a status that has rows (with only drafts, Active would show the same empty view).
  const withRows = STATUSES.find((s) => s.id !== status && counts[s.id] > 0);
  const none = (noun: string, cards: MissionCard[], fallback: string) => (filtered ? `No ${noun} matches that filter.` : cards.length ? `No ${noun}s with this status.` : fallback);

  const toolbar = (
    <>
      <label className="a-field">
        <Icon name="search" />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={phone ? "Filter…" : `Filter ${all.length} missions, initiatives and investigations…`} aria-label="Filter missions, initiatives and investigations" />
      </label>
      <Link className="mr-investigations-link" href={INVESTIGATIONS_PATH}>Investigations</Link>
      <CompactFilters summary={project || (!q && status !== "active") ? "On" : undefined}>
        <div className="a-seg" role="group" aria-label="Status">
          {STATUSES.map((s) => (
            <button key={s.id} type="button" aria-pressed={!q && status === s.id} onClick={() => { setQuery(""); setStatus(s.id); }}>
              {s.label} {counts[s.id]}
            </button>
          ))}
        </div>
        {projects.length ? (
          <select className="mr-project" aria-label="Filter by project" value={project} onChange={(e) => setProject(e.target.value)}>
            <option value="">All projects</option>
            {projects.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
        ) : null}
      </CompactFilters>
    </>
  );

  const empty = (
    <>
      {all.length === 0 ? (
        <EmptyBlock className="mr-empty" title="No missions yet" actions={<Link className="s-btn" data-variant="open" href="/library">Open the Library</Link>}>
          A mission groups the tasks, checkpoints and sessions of one piece of work.
        </EmptyBlock>
      ) : (
        <EmptyBlock
          className="mr-empty"
          title={filtered ? "Nothing matches that filter" : "Nothing with this status"}
          actions={
            filtered ? (
              <button type="button" className="s-btn" onClick={() => { setQuery(""); setProject(""); }}>Clear the filter</button>
            ) : withRows ? (
              <button type="button" className="s-btn" onClick={() => setStatus(withRows.id)}>Show {withRows.label.toLowerCase()} ({counts[withRows.id]})</button>
            ) : null
          }
        >
          {filtered ? "No mission, initiative or investigation matches." : "Every record has another status."}
        </EmptyBlock>
      )}
      {showGround ? <OpenGround ground={data.openGround} today={today} /> : null}
    </>
  );

  return (
    <div className="missions">
      <RecordTitle />
      <div className="missions-head">
        <PageHeading
          title="Missions"
          sub={`${data.missions.length} mission${data.missions.length === 1 ? "" : "s"}${initiatives ? ` · ${initiatives} initiative${initiatives === 1 ? "" : "s"}` : ""} · ${needing} with something that needs you`}
        />
        <PageTabs
          label="Missions views"
          current="missions"
          tabs={[
            { id: "missions", label: "Missions", href: "/missions" },
            { id: "investigations", label: "Investigations", href: INVESTIGATIONS_PATH },
          ]}
        />
      </div>

      <div className="missions-body">
        <RegisterSplit
          label="Missions, initiatives and investigations"
          param="mission"
          shallow
          keepUnlisted
          backLabel="Missions"
          ids={ids}
          toolbar={toolbar}
          notice={tasksUnreadable ? "Could not read the tasks, so missions show no tasks or flags. Nothing was hidden on purpose." : null}
          empty={empty}
          list={() => (
            <>
              <Region id="mr-missions" title="Missions" note={`${missions.length} shown`}>
                <MissionRegister label="Missions" noun="mission" cards={missions} empty={none("mission", data.missions, "No missions yet.")} />
              </Region>
              {data.initiatives.length ? (
                <Region id="mr-meta" title="Dodd itself" note="initiatives and Dodd's own tasks">
                  <MissionRegister label="Dodd itself" noun="initiative" cards={metas} empty={none("initiative", data.initiatives, "No initiatives yet.")} />
                </Region>
              ) : null}
              <Region id="mr-investigations" title="Investigations" note={<>open is Draft, resolved is Complete · <Link href={INVESTIGATIONS_PATH}>open the workbench</Link></>}>
                <MissionRegister label="Investigations" noun="investigation" cards={invs} empty={none("investigation", data.investigations, "No investigations yet.")} />
              </Region>
              {showGround ? <OpenGround ground={data.openGround} today={today} /> : null}
            </>
          )}
          inspector={(id) => inspectorFor(id, data, inspects, unreadableRoadmaps)}
        />
      </div>
    </div>
  );
}
