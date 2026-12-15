// The native overview of a project (frames 0118 H4 and 0133 H13): its counts, missions, the questions waiting
// on the owner, its tasks and the work recorded on them. Built only from what the workspace holds, with no
// project markup: it is the page `?tab=overview` always shows. Server-safe: no hooks.
// Styles: app/styles/projects.css. Pinned by scripts/project-hub.selftest.ts.

import Link from "next/link";
import { EmptyBlock } from "@/components/ui/StateBlocks";
import type { ProjectDetail, ProjectTaskLine } from "@/lib/projects-model";

function TaskRows({ tasks }: { tasks: ProjectTaskLine[] }) {
  return (
    <ul className="pj-list">
      {tasks.map((t) => (
        <li key={t.id}>
          <Link href={`/tasks?task=${encodeURIComponent(t.id)}`}><b>{t.key}</b> {t.title}</Link>
          <span data-late={t.late || undefined}>{t.statusLabel}{t.due ? ` · due ${t.due}` : ""}{t.late ? " · overdue" : ""}</span>
        </li>
      ))}
    </ul>
  );
}

export function ProjectOverview({ project: p }: { project: ProjectDetail }) {
  const empty = !p.openTasks.length && !p.recentClosed.length && !p.missions.length && !p.questionList.length;
  return (
    <>
      <dl className="pj-stats" aria-label="Counts">
        <div><dt>Open tasks</dt><dd>{p.open}</dd></div>
        <div><dt>Completed</dt><dd data-tone={p.closed ? "ok" : undefined}>{p.closed}</dd></div>
        <div><dt>Needs decision</dt><dd data-tone={p.questions ? "warn" : undefined}>{p.questions}</dd></div>
        <div><dt>Overdue</dt><dd data-tone={p.late ? "warn" : undefined}>{p.late}</dd></div>
      </dl>
      {empty ? (
        <EmptyBlock title={`Nothing is filed under ${p.name} yet`} className="pj-empty">
          Tasks filed under <code>{p.key}</code>, missions that name it and questions about its tasks appear here.
        </EmptyBlock>
      ) : (
        <div className="pj-overview">
          <div className="pj-col">
            <section className="pj-panel" aria-label="Missions">
              <header><h2>Missions ({p.missions.length})</h2><span>No combined percentage: each mission counts its own</span></header>
              {p.missions.length ? (
                <ul className="pj-list">
                  {p.missions.map((m) => (<li key={m.slug}><Link href={m.href}>{m.title}</Link><span>{m.status}</span></li>))}
                </ul>
              ) : (<p className="pj-quiet">No mission names this project.</p>)}
            </section>
            <details className="pj-panel" open>
              <summary><h2>{p.name} review decisions ({p.questionList.length})</h2></summary>
              {p.questionList.length ? (
                <ul className="pj-list">
                  {p.questionList.map((q) => (<li key={q.id}><Link href="/review">{q.question}</Link><span>{q.id}</span></li>))}
                </ul>
              ) : (<p className="pj-quiet">No open question is about this project’s tasks.</p>)}
            </details>
          </div>
          <div className="pj-col">
            <section className="pj-panel" aria-label="Tasks">
              <header>
                <h2>Tasks ({p.open} open · {p.closed} completed)</h2>
                <Link href={`/tasks?project=${encodeURIComponent(p.key)}`}>All tasks →</Link>
              </header>
              {p.openTasks.length || p.recentClosed.length ? (
                <>
                  <TaskRows tasks={p.openTasks} />
                  {p.open > p.openTasks.length ? <p className="pj-quiet">{p.open - p.openTasks.length} more open on the Tasks page.</p> : null}
                  {p.recentClosed.length ? <TaskRows tasks={p.recentClosed} /> : null}
                </>
              ) : (<p className="pj-quiet">No tasks are filed under this project.</p>)}
            </section>
            <details className="pj-panel" open>
              <summary><h2>Recent work</h2></summary>
              {p.recent.length ? (
                <ul className="pj-list">
                  {p.recent.map((r) => (<li key={`${r.kind}:${r.id}`}><Link href={r.href}>{r.title}</Link><span>{r.meta}</span></li>))}
                </ul>
              ) : (<p className="pj-quiet">Nothing recorded yet.</p>)}
            </details>
          </div>
        </div>
      )}
    </>
  );
}
