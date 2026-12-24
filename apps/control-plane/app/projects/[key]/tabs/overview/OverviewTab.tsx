"use client";

// The Overview of a project (frame 0051): on the left what is planned and done, on the right what happens now. On a phone it is one column.
// Styles: app/styles/dodd-project.css. Pinned by scripts/project-page.selftest.ts and e2e/specs/38-project-page.spec.mjs.

import Link from "next/link";
import { useContext, useMemo, useState } from "react";
import { CopyButton, Icon, Progress, Row, RowFact, RowList, Status, Tag, TaskRow, Time, ValueWidget, WorkingNow } from "@dodd/ui";
import { isOpen } from "@dodd/tasks/derive";
import type { Task } from "@dodd/tasks";
import { FeedRow } from "@/components/activity/FeedRow";
import { RecordLinks, type RecordLink } from "@/components/page/record-context";
import { RefreshCached } from "@/components/page/RefreshCached";
import { useLast, useProjectPage } from "@/components/projects/project-context";
import { useShownRows } from "@/components/projects/ProjectRecords";
import type { PageView } from "@/lib/pages/page-view";
import type { TabProject } from "@/lib/pages/project-tab";
import { stateOf } from "@/lib/pages/task-fields";
import { recordAt } from "@/lib/pages/project-records";
import { countsTied } from "@/lib/mission-checkpoints";
import { counted } from "@/lib/pages/words";
import type { WorktreeRow } from "@/lib/project-worktrees";
import type { Tie, TieAgent } from "@/lib/ties";
import { dateInZone } from "@/lib/zone-time";
import { Part } from "@/components/projects/Part";
import type { Fact, Overview } from "./load";

const enc = encodeURIComponent;
/** As many worktrees stand there until all are asked for. */
const FEW = 5;
/** These rows stand in a part of the page, so each column is as wide as what is in it, and the title has the rest. */
const MISSION_COLUMNS = { progress: 128, figure: 68, wide: true } as const;
/** A mission without a change for this long is quiet. */
const QUIET_MS = 3 * 86_400_000;

const noneActive = (n: number, one: string) => (n === 1 ? `Its only ${one} isn't active` : `None of the ${n} ${one}s is active`);

/** The first agent of each task, for a row that has room for one mark. */
const first = (working: readonly TieAgent[] = []) => (working[0] ? { startedAt: working[0].startedAt, href: working[0].href } : null);

const SAID = { ok: { kind: "healthy", label: "OK" }, warn: { kind: "attention", label: "Warning" }, danger: { kind: "failed", label: "Problem" } } as const;

function FactValue({ fact: { label, state, value, unit, asOf, status } }: { fact: Fact }) {
  const { clock } = useProjectPage();
  return <li><ValueWidget label={label} state={state} value={value} unit={unit} asOf={asOf ? { value: asOf, ...clock } : null} status={status && SAID[status]} /></li>;
}

function Agent({ agent: { task, branch, href, startedAt }, link }: { agent: TieAgent; link: (id: string) => RecordLink }) {
  const { clock } = useProjectPage();
  const title = task?.title ?? (branch ? `Branch ${branch}` : "No task");
  return (
    <Row
      recordKey={task ? task.key ?? task.id : null} title={title} {...(task ? link(task.id) : {})}
      meta={[<WorkingNow key="mark" {...clock} as={Link} startedAt={startedAt} href={href} of={title} />]}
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
        usedBy ? <Link key="used" className="dodd-focus" data-part="used" href={usedBy.href} aria-label={`Agent working now: ${repo}, ${branch ?? "no branch"}`}><Status kind="running" label="Agent working now" /></Link> : null,
        <RowFact key="state" {...worktreeWords(row)} />,
        changedAt ? <Time key="at" value={changedAt} {...clock} format="ago" exact="row" /> : null,
      ]}
      actions={<CopyButton value={path} label={`Copy path of ${repo}, ${branch ?? "no branch"}`} />}
    />
  );
}

/** What waits in a mission leads to the item, and several to the mission, whose panel names each. Not to Review with this project: an idea or a
 *  lesson from a session has no project, so that list wouldn't show it. */
const waitingIn = (tie: Tie | undefined, { href, linkProps }: RecordLink) => (tie?.waiting.length ? { count: tie.waiting.length, href: tie.waiting.length === 1 ? tie.waiting[0]!.href : href, linkProps: tie.waiting.length === 1 ? undefined : linkProps } : undefined);

export function OverviewTab({ project: { key }, view }: { project: TabProject; view: PageView<Overview> }) {
  const { clock, ties } = useProjectPage();
  const facts = useLast(view.facts), missions = useLast(view.missions), roadmaps = useLast(view.roadmaps);
  const tasks = useLast(view.tasks), worktrees = useLast(view.worktrees), activity = useLast(view.activity);
  const [allTrees, setAllTrees] = useState(false);
  const trees = worktrees?.worktrees?.rows ?? [];
  const tab = (id: string) => `/projects/${enc(key)}?tab=${id}`;
  const here = useContext(RecordLinks)!;
  /** Its link on this page, where that is a task or a mission. */
  const opens = (href: string | null) => {
    const record = recordAt(href);
    return record && here[record.kind](record.id);
  };
  // Who works now comes last, up to a second later: nobody waits for that.
  const read = Boolean(missions && roadmaps && tasks && activity);
  useShownRows(useMemo(() => (read ? [...(missions?.rows ?? []).map((m) => ({ ...m, project: key })), ...(tasks?.rows ?? [])] : null), [read, missions, tasks, key]));
  const active = (rows: Awaited<Overview["missions"]>["rows"]) => rows.filter((m) => m.status === "active");
  return (
    <div className="dodd-project-overview">
      <div data-part="plan">
        <Part id="facts" title="Project facts" view={facts} hidden={(v) => !v.facts.length} none={() => null} rows={1}>
          {(v) => (
            <>
              <ul data-part="values">{v.facts.map((f) => <FactValue key={f.id} fact={f} />)}</ul>
              {v.feeds ? <RefreshCached className="dodd-project-feeds" what="feed values" url={`/api/projects/${enc(key)}/feeds`} summary={v.feeds} /> : null}
            </>
          )}
        </Part>
        <Part
          id="missions" title="Active missions" view={missions} all={{ href: tab("missions"), label: "All missions", tab: true }}
          none={(v) => (active(v.rows).length ? null : v.rows.length ? noneActive(v.rows.length, "mission") : "No missions yet")}
        >
          {(v) => (
            <RowList label="Active missions" layout={MISSION_COLUMNS}>
              {active(v.rows).map((m) => {
                const tie = ties?.missions[m.slug], session = first(tie?.working), waiting = waitingIn(tie, here.mission(m.slug));
                const fresh = clock.now - Date.parse(m.lastActivity) < QUIET_MS;
                // Who works on it stands in the place of how it is, as in the frame.
                return (
                  <Row
                    key={m.slug} as={Link} {...here.mission(m.slug)} recordKey={key} title={m.title} progress={m.progress.total ? { ...countsTied(m.steps, ties?.steps), label: "Checkpoints", figure: "of" } : null}
                    meta={[
                      session ? <WorkingNow key="state" {...session} {...clock} as={Link} of={m.title} /> : <Status key="state" kind={fresh ? "done" : "todo"} label={fresh ? "On track" : "Quiet"} />,
                      waiting ? <RowFact key="waiting" text={`${waiting.count} waiting`} href={waiting.href} linkProps={waiting.linkProps} tone="attention" as={Link} of={m.title} /> : null,
                      <Time key="at" value={m.lastActivity} {...clock} format="ago" exact="row" />,
                    ]}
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
                <li key={slug}><Progress as={Link} href={`/roadmaps/${enc(slug)}`} label={title} showLabel figure="of" total={counts.total} done={counts.done} running={counts.doing} waiting={counts.waiting} blocked={counts.blocked} /><Icon name="chevron-right" /></li>
              ))}
            </ul>
          )}
        </Part>
        <Part id="tasks" title="Recent tasks" view={tasks} all={{ href: tab("tasks"), label: "All tasks", tab: true }} none={(v) => (v.rows.length ? null : "No tasks yet")} rows={5}>
          {(v) => (
            <RowList label="Recent tasks">
              {v.rows.map((t) => (
                <TaskRow key={t.id} {...clock} className="dodd-row-dated" {...here.task(t.id)} recordKey={t.key ?? t.id} title={t.title} owner={t.owner} due={isOpen(t as Task) ? t.due : null} status={stateOf(t as Task, v.statuses, dateInZone(clock.now, clock.timeZone))} />
              ))}
            </RowList>
          )}
        </Part>
      </div>
      <div data-part="now">
        <Part id="agents" title="Agents working now" view={ties} all={ties && !ties.error && !ties.partial.length ? `${ties.working.length} active` : undefined} none={(v) => (v.working.length ? null : "No agent works on it now")} rows={2}>
          {(v) => <RowList label="Agents working now" layout={{ key: 88 }}>{v.working.map((a) => <Agent key={a.session} agent={a} link={here.task} />)}</RowList>}
        </Part>
        <Part
          id="worktrees" title="Worktrees" view={worktrees} hidden={(v) => !v.worktrees && !v.partial.length} count={(v) => (v.worktrees?.state === "ok" ? v.worktrees.total : undefined)}
          all={trees.length > FEW ? { label: allTrees ? "Show fewer" : worktrees!.worktrees!.total > trees.length ? `Show ${trees.length} of ${worktrees!.worktrees!.total}` : `Show all ${trees.length}`, open: allTrees, onToggle: () => setAllTrees(!allTrees) } : undefined}
          none={({ worktrees: w }) => (!w || w.rows.length ? null : w.state === "waiting" ? "The worktrees were not looked for yet" : "No worktrees")}
        >
          {(v) => (v.worktrees ? <RowList label="Worktrees">{v.worktrees.rows.slice(0, allTrees ? undefined : FEW).map((w) => <Worktree key={w.path} row={w} />)}</RowList> : null)}
        </Part>
        <Part id="activity" title="Recent activity" view={activity} all={{ href: `/activity?project=${enc(key)}`, label: "All activity" }} none={(v) => (v.rows.length ? null : "Nothing happened yet")} rows={5}>
          {(v) => <RowList label="Recent activity" layout={{ lead: 72 }}>{v.rows.map((e) => <FeedRow key={e.id} event={e} {...clock} ago here={opens(e.href)} />)}</RowList>}
        </Part>
      </div>
    </div>
  );
}
