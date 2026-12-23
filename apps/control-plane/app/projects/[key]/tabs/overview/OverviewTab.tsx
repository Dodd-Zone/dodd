"use client";

// The Overview of a project (frame 0051): on the left what is planned and done, on the right what happens now. On a phone it is one column.
// Styles: app/styles/dodd-project.css. Pinned by scripts/project-page.selftest.ts and e2e/specs/38-project-page.spec.mjs.

import Link from "next/link";
import { useState } from "react";
import { CopyButton, MissionRow, Progress, Row, RowFact, RowList, Status, Tag, TaskRow, TextLink, Time, ValueWidget, WorkingNow } from "@dodd/ui";
import { isOpen } from "@dodd/tasks/derive";
import type { Task } from "@dodd/tasks";
import { FeedRow } from "@/components/activity/FeedRow";
import { useLast, useProjectPage } from "@/components/projects/project-context";
import { RefreshControl } from "@/components/ui/RefreshControl";
import type { PageView } from "@/lib/pages/page-view";
import type { TabProject } from "@/lib/pages/project-tab";
import { stateOf } from "@/lib/pages/task-fields";
import { recordHref } from "@/lib/pages/project-records";
import { counted } from "@/lib/pages/words";
import type { WorktreeRow } from "@/lib/project-worktrees";
import type { TieAgent } from "@/lib/ties";
import { dateInZone } from "@/lib/zone-time";
import { Part } from "@/components/projects/Part";
import type { Fact, Overview } from "./load";

const enc = encodeURIComponent;
/** As many worktrees stand there until all are asked for. */
const FEW = 5;
/** A mission without a change for this long is quiet. */
const QUIET_MS = 3 * 86_400_000;

const noneActive = (n: number, one: string) => (n === 1 ? `Its only ${one} isn't active` : `None of the ${n} ${one}s is active`);
const OLD_PACK = { text: "The installed Worktrees pack doesn't say whose a worktree is", action: <TextLink as={Link} href="/system?tab=versions" label="Versions and updates" /> };

/** The first agent of each task, for a row that has room for one mark. */
const first = (working: readonly TieAgent[] = []) => (working[0] ? { startedAt: working[0].startedAt, href: working[0].href } : null);

function FactValue({ fact: { label, state, value, unit, asOf } }: { fact: Fact }) {
  const { clock } = useProjectPage();
  return <li><ValueWidget label={label} state={state} value={value} unit={unit} asOf={asOf ? { value: asOf, ...clock } : null} /></li>;
}

function Agent({ agent: { task, branch, href, startedAt }, tasks }: { agent: TieAgent; tasks: (id: string) => string }) {
  const { clock } = useProjectPage();
  return (
    <Row
      as={Link} recordKey={task ? task.key ?? task.id : null} title={task?.title ?? (branch ? `Branch ${branch}` : "No task")} href={task ? tasks(task.id) : null}
      meta={[<WorkingNow key="mark" {...clock} as={Link} startedAt={startedAt} href={href} />]}
    />
  );
}

/** What there is to say about the state of a worktree, the most important first. */
function worktreeWords({ missing, merged, removable, changed, unpushed }: WorktreeRow): { text: string; tone?: "warning" | "quiet" } {
  if (missing) return { text: "folder missing", tone: "warning" };
  if (merged && removable) return { text: "merged, can be removed", tone: "quiet" };
  const parts = [changed ? counted(changed, "changed file") : changed === 0 ? "clean" : "", unpushed ? `${unpushed} not pushed` : ""].filter(Boolean);
  return { text: parts.join(" · ") || "state unknown", tone: changed || unpushed ? undefined : "quiet" };
}

function Worktree({ row }: { row: WorktreeRow }) {
  const { clock } = useProjectPage();
  const { repo, branch, path, usedBy, changedAt } = row;
  return (
    <Row
      title={repo} lead={null} note={<Tag kind="source" label={branch} />}
      meta={[
        usedBy ? <Link key="used" className="dodd-focus" href={usedBy.href}><Status kind="running" label="Agent working now" /></Link> : null,
        <RowFact key="state" {...worktreeWords(row)} />,
        changedAt ? <Time key="at" value={changedAt} {...clock} format="ago" exact="row" /> : null,
      ]}
      actions={<CopyButton value={path} label={`Copy path of ${repo}, ${branch ?? "no branch"}`} />}
    />
  );
}

export function OverviewTab({ project: { key }, view }: { project: TabProject; view: PageView<Overview> }) {
  const { clock, ties } = useProjectPage();
  const facts = useLast(view.facts), missions = useLast(view.missions), roadmaps = useLast(view.roadmaps);
  const tasks = useLast(view.tasks), worktrees = useLast(view.worktrees), activity = useLast(view.activity);
  const [allTrees, setAllTrees] = useState(false);
  const trees = worktrees?.worktrees?.rows ?? [];
  const tab = (id: string) => `/projects/${enc(key)}?tab=${id}`;
  const taskHref = (id: string) => recordHref(key, "tasks", id);
  const active = (rows: Awaited<Overview["missions"]>["rows"]) => rows.filter((m) => m.status === "active");
  return (
    <div className="dodd-project-overview">
      <div data-part="plan">
        <Part id="facts" title="Project facts" view={facts} hidden={(v) => !v.facts.length} none={() => null} rows={1}>
          {(v) => (
            <>
              <ul data-part="values">{v.facts.map((f) => <FactValue key={f.id} fact={f} />)}</ul>
              {v.feeds ? <RefreshControl summary={v.feeds} url={`/api/projects/${enc(key)}/feeds`} label="Refresh feed values" /> : null}
            </>
          )}
        </Part>
        <Part
          id="missions" title="Active missions" view={missions} all={{ href: tab("missions"), label: "All missions", tab: true }}
          none={(v) => (active(v.rows).length ? null : v.rows.length ? noneActive(v.rows.length, "mission") : "No missions yet")}
        >
          {(v) => (
            <RowList label="Active missions" layout="mission">
              {active(v.rows).map((m) => {
                const tie = ties?.missions[m.slug], session = first(tie?.working);
                return (
                  <MissionRow
                    key={m.slug} {...clock} as={Link} href={recordHref(key, "missions", m.slug)} recordKey={key} title={m.title} progress={m.progress}
                    session={session} waiting={tie?.waiting.length ? { count: tie.waiting.length, href: `/review?project=${enc(key)}` } : undefined} lastActivity={m.lastActivity}
                    status={session || clock.now - m.lastActivity < QUIET_MS ? { kind: "done", label: "On track" } : { kind: "todo", label: "Quiet" }}
                  />
                );
              })}
            </RowList>
          )}
        </Part>
        <Part
          id="roadmaps" title="Roadmap progress" view={roadmaps} all={{ href: tab("roadmaps"), label: "All roadmaps", tab: true }}
          none={(v) => (v.rows.length ? null : v.others ? noneActive(v.others, "roadmap") : "No roadmaps yet")} rows={2}
        >
          {(v) => (
            <ul data-part="bars">
              {v.rows.map(({ slug, title, counts }) => (
                <li key={slug}><Progress as={Link} href={`/roadmaps/${enc(slug)}`} label={title} showLabel figure="of" total={counts.total} done={counts.done} running={counts.doing} waiting={counts.waiting} blocked={counts.blocked} /></li>
              ))}
            </ul>
          )}
        </Part>
        <Part id="tasks" title="Recent tasks" view={tasks} all={{ href: tab("tasks"), label: "All tasks", tab: true }} none={(v) => (v.rows.length ? null : "No tasks yet")} rows={5}>
          {(v) => (
            <RowList label="Recent tasks" layout="task">
              {v.rows.map((t) => (
                <TaskRow key={t.id} {...clock} as={Link} href={taskHref(t.id)} recordKey={t.key ?? t.id} title={t.title} owner={t.owner} due={isOpen(t as Task) ? t.due : null} status={stateOf(t as Task, v.statuses, dateInZone(clock.now, clock.timeZone))} />
              ))}
            </RowList>
          )}
        </Part>
      </div>
      <div data-part="now">
        <Part id="agents" title="Agents working now" view={ties} all={ties && !ties.error && !ties.partial.length ? `${ties.working.length} active` : undefined} none={(v) => (v.working.length ? null : "No agent works on it now")} rows={2}>
          {(v) => <RowList label="Agents working now" layout={{ key: 88 }}>{v.working.map((a) => <Agent key={a.session} agent={a} tasks={taskHref} />)}</RowList>}
        </Part>
        <Part
          id="worktrees" title="Worktrees" view={worktrees} hidden={(v) => !v.worktrees && !v.partial.length} count={(v) => (v.worktrees?.state === "ok" ? v.worktrees.total : undefined)}
          all={trees.length > FEW ? { label: allTrees ? "Show fewer" : worktrees!.worktrees!.total > trees.length ? `Show ${trees.length} of ${worktrees!.worktrees!.total}` : `Show all ${trees.length}`, open: allTrees, onToggle: () => setAllTrees(!allTrees) } : undefined}
          none={({ worktrees: w }) => (!w || w.rows.length ? null : w.state === "old" ? OLD_PACK : w.state === "waiting" ? "The worktrees were not looked for yet" : "No worktrees")}
        >
          {(v) => (v.worktrees ? <RowList label="Worktrees">{v.worktrees.rows.slice(0, allTrees ? undefined : FEW).map((w) => <Worktree key={w.path} row={w} />)}</RowList> : null)}
        </Part>
        <Part id="activity" title="Recent activity" view={activity} all={{ href: `/activity?project=${enc(key)}`, label: "All activity" }} none={(v) => (v.rows.length ? null : "Nothing happened yet")} rows={5}>
          {(v) => <RowList label="Recent activity" layout={{ lead: 72 }}>{v.rows.map((e) => <FeedRow key={e.id} event={e} {...clock} ago />)}</RowList>}
        </Part>
      </div>
    </div>
  );
}
