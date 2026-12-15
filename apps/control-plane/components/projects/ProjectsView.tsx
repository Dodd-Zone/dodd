"use client";

// Projects (/projects, frame 0112 W7): every project the workspace knows, with the open tasks and the
// questions waiting on the owner, and the tasks that belong to no project. A project with a
// project.yaml and one that only the task settings know (a legacy row) are listed together; a
// manifest that does not validate is named, never hidden. Details open in the Inspector beside the
// list (a sheet at 1240px and below, a full page on a phone).

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Inspector } from "@/components/ui/Inspector";
import { PageHeading, RegisterLayout } from "@/components/ui/PageFrame";
import { EmptyBlock, ErrorBlock, PartialBlock } from "@/components/ui/StateBlocks";
import { ProjectRegister, ProjectStatus } from "@/components/projects/ProjectRegister";
import type { ProjectQuestion, ProjectTaskLine, ProjectsModel } from "@/lib/projects-model";

/** What the inspector shows for each project besides its counts: the first open tasks and the questions waiting on the owner. */
export type ProjectGlance = Record<string, { tasks: ProjectTaskLine[]; questions: ProjectQuestion[] }>;

export function ProjectsView({ model, glance = {}, error }: { model: ProjectsModel | null; glance?: ProjectGlance; error?: string }) {
  const [selected, setSelected] = useState<string | null>(null);
  // Beside the register (above 1240px) the first project is open at first, so the split is never an empty column.
  // Where the inspector is a sheet or a page (a narrower window, a phone), nothing opens until it is asked for.
  const first = model?.projects[0]?.key ?? null;
  useEffect(() => {
    if (first && window.matchMedia("(min-width: 1241px)").matches) setSelected((cur) => cur ?? first);
  }, [first]);
  const opener = useRef<HTMLElement | null>(null);
  const close = () => {
    setSelected(null);
    const back = opener.current;
    if (back) requestAnimationFrame(() => back.focus());
  };

  if (!model) {
    return (
      <div className="projects">
        <PageHeading title="Projects" />
        <ErrorBlock title="Could not read the projects" source="content/projects/*/project.yaml">{error}</ErrorBlock>
      </div>
    );
  }
  const { projects, invalid, unassigned, openTotal, otherLabels } = model;
  const others = otherLabels.reduce((n, o) => n + o.open, 0);
  const open = projects.reduce((n, p) => n + p.open, 0);
  const missions = projects.reduce((n, p) => n + p.missions.length, 0);
  const active = projects.filter((p) => p.status === "active").length;
  const chosen = projects.find((p) => p.key === selected);
  // One count, the set Tasks lists (every open task): the total, then the part in projects, the part with no project
  // and the part under labels no project claims, so the parts always add up.
  const total = openTotal;
  const sub = projects.length ? (
    <>
      {projects.length} project{projects.length === 1 ? "" : "s"} ({active} active) · {total} open · {open} in projects ·{" "}
      {unassigned.open ? <Link href="/tasks?unfiled=1">{unassigned.open} without a project</Link> : "0 without a project"}{others ? <> · <Link href={otherLabels.length === 1 ? `/tasks?project=${encodeURIComponent(otherLabels[0].label)}` : "#pj-other-labels"}>{others} under other labels</Link></> : null} · {missions} mission{missions === 1 ? "" : "s"}
    </>
  ) : "No projects yet";

  const unassignedSection = (
    <section className="pj-panel" aria-label="Tasks without a project">
      <header><h2>Tasks without a project</h2><span>{unassigned.open} open task{unassigned.open === 1 ? "" : "s"} with no project</span></header>
      {unassigned.tasks.length ? (
        <ul className="pj-list">
          {unassigned.tasks.map((t) => (
            <li key={t.id}>
              <Link href={`/tasks?task=${encodeURIComponent(t.id)}`}>{t.title}</Link>
              <span>{t.key} · {t.statusLabel}{t.due ? ` · due ${t.due}` : ""}{t.late ? " · overdue" : ""}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="pj-quiet">Every open task has a project.</p>
      )}
    </section>
  );

  const otherSection = otherLabels.length ? (
    // Tasks has no filter for several labels at once: with more than one, the header links here.
    <section className="pj-panel" id="pj-other-labels" aria-label="Tasks under other labels">
      <header><h2>Tasks under other labels</h2><span>{others} open task{others === 1 ? "" : "s"} whose project is not listed{projects.length ? " above" : ""}</span></header>
      <ul className="pj-list">
        {otherLabels.map((o) => (
          <li key={o.label}>
            <Link href={`/tasks?project=${encodeURIComponent(o.label)}`}>{o.label}</Link>
            <span>{o.open} open</span>
          </li>
        ))}
      </ul>
    </section>
  ) : null;

  return (
    <div className="projects">
      <PageHeading title="Projects" sub={sub} />
      {invalid.length ? (
        <PartialBlock title={`${invalid.length} project file${invalid.length === 1 ? " is" : "s are"} not valid`}
          items={invalid.map((i) => ({ name: i.file, outcome: "Not listed: fix the file", tone: "warn" as const }))}>
          The other projects are listed. Tasks filed under a broken project stay as they were.
        </PartialBlock>
      ) : null}
      {projects.length ? (
        <RegisterLayout
          label="Projects"
          list={(
            <>
              <ProjectRegister projects={projects} selected={selected} onSelect={(key, el) => { opener.current = el; setSelected(key); }} />
              {unassignedSection}
              {otherSection}
            </>
          )}
          inspector={chosen ? (
            <Inspector title={chosen.name} meta={<>{chosen.key} · <ProjectStatus status={chosen.status} /></>} open onClose={close} closeLabel="Back"
              actions={<Link className="c-btn" href={`/projects/${chosen.key}`}>Open project</Link>}>
              <dl className="pj-facts">
                <dt>Repositories</dt><dd>{chosen.repos.length ? chosen.repos.join(", ") : "None"}</dd>
                <dt>Tasks</dt><dd>{chosen.open} open · {chosen.closed} completed{chosen.late ? ` · ${chosen.late} overdue` : ""}</dd>
                <dt>Decisions</dt><dd>{chosen.questions} waiting on you</dd>
                {chosen.purpose ? (<><dt>Purpose</dt><dd>{chosen.purpose}</dd></>) : null}
                {chosen.source === "tasks" ? (<><dt>Workspace</dt><dd>Task settings only: add a project.yaml for branding and pages.</dd></>) : null}
              </dl>
              {glance[chosen.key]?.tasks.length ? (
                <section className="pj-panel" aria-label="Open tasks">
                  <header><h2>Open tasks</h2><span>{chosen.open} open · {chosen.closed} completed</span></header>
                  <ul className="pj-list">
                    {glance[chosen.key].tasks.map((t) => (<li key={t.id}><Link href={`/tasks?task=${encodeURIComponent(t.id)}`}><b>{t.key}</b> {t.title}</Link><span data-late={t.late || undefined}>{t.statusLabel}{t.due ? ` · due ${t.due}` : ""}</span></li>))}
                  </ul>
                </section>
              ) : null}
              {glance[chosen.key]?.questions.length ? (
                <section className="pj-panel" aria-label="Waiting on you">
                  <header><h2>Waiting on you</h2><span>{chosen.questions} in Review</span></header>
                  <ul className="pj-list">
                    {glance[chosen.key].questions.map((q) => (<li key={q.id}><Link href="/review">{q.question}</Link><span>{q.id}</span></li>))}
                  </ul>
                </section>
              ) : null}
              {chosen.missions.length ? (
                <section className="pj-panel" aria-label="Missions">
                  <header><h2>Missions ({chosen.missions.length})</h2></header>
                  <ul className="pj-list">
                    {chosen.missions.map((m) => (<li key={m.slug}><Link href={m.href}>{m.title}</Link><span>{m.status}</span></li>))}
                  </ul>
                </section>
              ) : null}
            </Inspector>
          ) : undefined}
        />
      ) : (
        <EmptyBlock title="No projects yet" className="pj-empty">
          A project is a folder in <code>content/projects/&lt;name&gt;/</code> with a <code>project.yaml</code> that gives it a key and a name, or a project added in the task settings.
        </EmptyBlock>
      )}
      {projects.length ? null : <>{unassignedSection}{otherSection}</>}
    </div>
  );
}
