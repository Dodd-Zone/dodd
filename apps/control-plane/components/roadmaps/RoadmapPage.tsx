"use client";

// One roadmap (frame 0055): where the plan stands, stream by stream. It reads, and writes nothing of the workspace: a step opens its
// task beside the steps, as a list does, in the panel of the Tasks page, and what waits for the owner is decided in Review. The state of the toolbar is in the address; which streams
// are folded is not kept. Styles: app/styles/dodd-roadmap.css. Pinned by e2e/specs/39-roadmap-page.spec.mjs.

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import {
  Button, ChoiceChips, Disclosure, EmptyState, Icon, InlineAlert, Key, Progress, RecordHeader, RegisterToolbar, Row, RowFact,
  RowList, SearchField, Status, Tag, TextLink, Time, Tooltip, WorkingNow, timeWords, type RowLayout,
} from "@dodd/ui";
import type { CleanHtml } from "@dodd/ui/document/html";
import { FilterSelect } from "@/components/page/FilterSelect";
import { ListContext } from "@/components/page/record-context";
import { useRecordPanel } from "@/components/page/RecordPanel";
import { useAdoptedEntries } from "@/components/page/use-adopted-entries";
import { useListAddress } from "@/components/page/use-list-address";
import { useListFocus } from "@/components/page/use-list-focus";
import { useListSteps } from "@/components/page/use-list-steps";
import { usePageRefresh } from "@/components/page/use-page-refresh";
import { usePhone } from "@/components/page/use-phone";
import { useRefresh } from "@/components/page/use-refresh";
import { useSearchFocus } from "@/components/page/use-search-focus";
import { StepWaits, TiesNote, useTies } from "@/components/page/use-ties";
import { useToolbarInView } from "@/components/page/use-toolbar-in-view";
import { useRecordName } from "@/components/shell/RecordTitle";
import { PageTitle } from "@/components/shell/TopBar";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import { TASK } from "@/components/tasks/task/TaskPanel";
import { RenderedDocument } from "@/components/ui/RenderedDocument";
import { one, text } from "@/lib/filter-params";
import type { ListFields } from "@/lib/pages/list-spec";
import type { RecordView } from "@/lib/pages/record-view";
import type { RoadmapPageView } from "@/lib/pages/roadmap";
import {
  barOf, driftingSteps, driftTip, driftWords, isOpenStep, lateDays, markOf, matches, prWords, ROADMAP_STATUS, stepsOf, STEP_FILTERS, totalWords,
  type Phase, type Section, type Step, STEP_MARK, type StepStatusFilter, type Stream,
} from "@/lib/roadmap-view";
import type { Tie } from "@/lib/ties";
import { PullRequestRefresh } from "./PullRequestRefresh";

const COLUMNS: RowLayout = { cells: [{ width: 0, end: true }, 16] };
const FIELDS: ListFields<Step> = {
  q: { kind: "search", label: "Search steps", param: text(), options: [] },
  status: { kind: "filter", label: "Status", param: one(STEP_FILTERS.map((f) => f.value), "open"), options: STEP_FILTERS },
};
const EMPTY_TIE: Tie = { waiting: [], working: [] };
/** A roadmap's page was left in this document: the next one is reached from within the app, also at the address that was loaded first. */
let left = false;
/** More cards than this would push the search of a phone out of sight. */
const MANY_STREAMS = 5;
/** What can say something of a step here and that the page doesn't name itself. */
const TIED = ["presence", "review", "question", "candidate", "proposal"];

/** A step's task, in the panel of the Tasks page: beside the steps, over them in a narrower window, and the page on a phone. */
const useTaskPanel = () => useRecordPanel(TASK);
type TaskPanels = ReturnType<typeof useTaskPanel>;

interface Clock {
  now: number;
  timeZone: string;
}

/** A task that is there opens beside the steps, also one whose file can't be read: the panel says why. */
const opens = (step: Step) => Boolean(step.task && (!step.task.lost || step.task.key));

/** The address of a section of this page, as a link to it from elsewhere writes it. */
const hashTarget = () => {
  const id = window.location.hash.slice(1);
  return /^(stream|phase)-/.test(id) ? id : null;
};

const taskIn = (address: string) => new URL(address).searchParams.get("task");

/** Text of the roadmap's files; a picture from another website waits for a press. */
const Text = ({ html }: { html: CleanHtml }) => <RenderedDocument html={html} headingLevel={3} />;

function Sections({ sections }: { sections: Section[] }) {
  return sections.map((s) => (
    <Disclosure key={s.id} label={s.title} detail={s.file} defaultOpen={s.open}>
      {s.error ? <InlineAlert tone="error" text={`This section can't be read: ${s.error}`} /> : s.html ? <Text html={s.html} /> : null}
    </Disclosure>
  ));
}

function StepRow({ step, tie, today, clock, link }: { step: Step; tie: Tie; today: string; clock: Clock; link?: ReturnType<TaskPanels["link"]> }) {
  const question = tie.waiting[0];
  // A step that a question holds is waiting, whatever its file says.
  const mark = question && isOpenStep(step) ? "waiting" : markOf(step, today);
  const late = lateDays(step, today);
  const notes = [
    step.task?.lost ? `Task ${step.task.key ?? step.task.id}: ${step.task.lost}` : null,
    step.ready ? "Ready to start" : null,
    step.waitsOn.length ? `Waits on ${step.waitsOn.join(", ")}` : null,
    step.drift,
    step.unproven ? "No proof: the note does not say what was checked" : null,
    step.note,
    ...step.files,
  ].filter(Boolean);
  const ago = (iso: string) => timeWords({ ...clock, value: iso, format: "ago" })?.text ?? "earlier";
  return (
    <Row
      as={Link}
      {...link}
      className={step.drift ? "rp-drifts" : undefined}
      lead={<Status className="rp-mark" {...STEP_MARK[mark]} />}
      title={step.title}
      tags={
        step.task?.key || step.prs.length || step.links.length || step.owner === "me" ? (
          <>
            {step.task?.key ? <Key value={step.task.key} /> : null}
            {step.owner === "me" && isOpenStep(step) ? <Tag label="Me" /> : null}
            {step.prs.map((pr) => (
              <a key={pr.href} className="dodd-focus rp-pr" data-state={pr.state ?? "unknown"} href={pr.href} target="_blank" rel="noopener noreferrer">
                <Tag label={prWords(pr, clock.now, ago)} />
              </a>
            ))}
            {step.links.map((l) => <span key={l.href} className="rp-link"><TextLink href={l.href} label={l.label} kind="external" /></span>)}
          </>
        ) : null
      }
      note={notes.length ? notes.join(" · ") : null}
      meta={[
        question ? (
          <StepWaits key="decide" waiting={question} of={step.title} />
        ) : tie.working.length ? (
          <WorkingNow key="working" as={Link} {...clock} startedAt={tie.working[0]!.startedAt ?? clock.now} href={tie.working[0]!.href} of={step.title} />
        ) : late ? (
          <RowFact key="late" tone="attention" text={`${late} ${late === 1 ? "day" : "days"} late`} />
        ) : null,
        link ? <span key="open" className="rp-open"><Icon name="chevron-right" /></span> : null,
      ]}
    />
  );
}

function PhaseRows({ stream, phase, steps, ...row }: { stream: Stream; phase: Phase; steps: Step[]; slug: string; ties: Record<string, Tie> | undefined; today: string; clock: Clock; panel: TaskPanels }) {
  return (
    <div className="rp-phase" id={phase.anchor} tabIndex={-1}>
      {phase.title ? <h3 className="rp-phase-title">{phase.title}</h3> : null}
      <RowList label={phase.title ? `${stream.title}, ${phase.title}` : stream.title} layout={COLUMNS}>
        {steps.map((step, i) => (
          <StepRow
            key={step.tie ?? i} step={step} today={row.today} clock={row.clock} tie={(step.tie && row.ties?.[`${row.slug}/${step.tie}`]) || EMPTY_TIE}
            link={opens(step) ? row.panel.link(step.task!.id) : undefined}
          />
        ))}
      </RowList>
    </div>
  );
}

/** A reading that fails keeps what was read before, under the alert; without one there is only the alert. */
export function RoadmapPage({ view }: { view: RecordView<RoadmapPageView> }) {
  const [good, setGood] = useState(view.error ? null : view);
  if (!view.error && view !== good) setGood(view);
  const [refreshing, refresh] = useRefresh();
  const alert = view.error ? (
    <InlineAlert tone="error" text={good ? "The roadmap can't be read now. What you see is from before." : "The roadmap can't be read"} sources={[view.error]} onRetry={refresh} retrying={refreshing} />
  ) : null;
  return good ? <Loaded view={good} failed={alert} /> : (
    <>
      <PageTitle title="Roadmap" trail={[{ href: "/roadmaps", label: "Roadmaps" }]} />
      <div className="dodd-page dodd-roadmap"><div className="rp-body">{alert}</div></div>
    </>
  );
}

function Loaded({ view, failed }: { view: RecordView<RoadmapPageView>; failed: ReactNode }) {
  useRecordName(view.slug, view.title);
  const timeZone = useWorkspaceZone() ?? "UTC";
  const phone = usePhone();
  const { now, changed, refresh, refreshing } = usePageRefresh(view.asOf, "/api/roadmaps/events", view);
  const clock = { now, timeZone };
  const ties = useTies(`roadmap=${encodeURIComponent(view.slug)}`);
  const held = (step: Step) => Boolean(step.tie && ties.now?.steps[`${view.slug}/${step.tie}`]?.waiting.length);
  const { values, set } = useListAddress(FIELDS, {}, true);
  const q = String(values.q).trim();
  const status = values.status as StepStatusFilter;
  const filtered = Boolean(q) || status !== "open";
  // "All" without a search hides nothing, also not a stream without steps.
  const narrowed = Boolean(q) || (status !== "open" && status !== "all");

  const search = useRef<HTMLInputElement>(null);
  useSearchFocus(search);
  // Opened from another page the focus is nowhere: it starts at the page. Not on a full load, where the skip link comes first,
  // and not under an address that names a section, which gets the focus itself.
  useEffect(() => {
    const loaded = performance.getEntriesByType("navigation")[0]?.name;
    const came = left || (loaded && new URL(loaded).pathname !== window.location.pathname);
    if (came && !hashTarget() && (document.activeElement ?? document.body) === document.body) document.getElementById("main-content")?.focus({ preventScroll: true });
    // Later, so that an effect that only runs twice does not count as a page that was left.
    return () => queueMicrotask(() => { left = true; });
  }, []);
  const panel = useTaskPanel();
  const { list, movedTo, watch } = useListFocus(Infinity, true, panel.record.id);
  const chosen = useToolbarInView(list, panel.record.id, values);

  // What is drawn: under a search only the streams that have a match; a stream that can't be read always.
  const kept = view.streams.map((stream) => ({
    stream,
    phases: stream.phases.map((phase) => ({ phase, steps: phase.steps.filter((s) => matches(s, status, q)) })).filter((p) => p.steps.length),
  }));
  const shown = kept.filter(({ stream, phases }) => stream.error || phases.length || !narrowed);
  const found = kept.reduce((n, { phases }) => phases.reduce((m, p) => m + p.steps.length, n), 0);
  const steps = view.streams.reduce((n, stream) => stream.phases.reduce((m, p) => m + p.steps.length, n), 0);

  // Which streams are open. Decided when a stream is first drawn under a filter and kept from then on, so that a change on disk
  // folds nothing under the reader.
  const key = `${status}\n${q}`;
  const [folds, setFolds] = useState<{ key: string; open: Record<string, boolean> }>({ key, open: {} });
  const open = folds.key === key ? folds.open : {};
  const fresh = shown.filter(({ stream }) => !(stream.id in open));
  if (folds.key !== key || fresh.length) {
    setFolds({ key, open: { ...open, ...Object.fromEntries(fresh.map(({ stream, phases }) => [stream.id, Boolean(stream.error) || (filtered ? phases.length > 0 : stepsOf(stream).some(isOpenStep))])) } });
  }
  const fold = useCallback((id: string, to: boolean) => setFolds((was) => ({ ...was, open: { ...was.open, [id]: to } })), []);

  // A link to a stream or a phase opens it, takes the filter away where that hides it, and puts the focus there.
  const [target, setTarget] = useState<string | null>(null);
  useEffect(() => {
    const go = (e?: HashChangeEvent) => {
      // Back from a task to an address with a section: that link was followed before the task opened. To follow it again would take
      // the focus off the row and lose the place.
      if (e && taskIn(e.oldURL) !== taskIn(e.newURL)) return;
      setTarget(hashTarget());
    };
    go();
    window.addEventListener("hashchange", go);
    return () => window.removeEventListener("hashchange", go);
  }, []);
  useAdoptedEntries();
  useEffect(() => {
    if (!target) return;
    const stream = view.streams.find((s) => s.anchor === target || s.phases.some((p) => p.anchor === target));
    if (!stream) return setTarget(null);
    const phase = stream.phases.find((p) => p.anchor === target);
    // A phase without steps is never drawn: the link leads to its stream.
    if (phase && !phase.steps.length) return setTarget(stream.anchor);
    const drawn = shown.find((s) => s.stream === stream);
    if (!drawn || (phase && !drawn.phases.some((p) => p.phase === phase))) {
      // Once: what "All" without a search doesn't draw, nothing draws.
      return status === "all" && !q ? setTarget(null) : set({ status: "all", q: "" });
    }
    if (!open[stream.id]) return fold(stream.id, true);
    const at = document.getElementById(target);
    if (!at) return;
    setTarget(null);
    at.scrollIntoView({ block: "start" });
    (phase ? at : at.querySelector("summary"))?.focus({ preventScroll: true });
  });
  const go = (anchor: string) => (e: MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    setTarget(anchor);
  };

  // "Drifting" leads to its steps, one after the other. The page as it opens shows none of them: each counts as closed.
  const drifting = driftingSteps(view.streams);
  const [sought, setSought] = useState<number | null>(null);
  const last = useRef(-1);
  const seek = () => {
    if (!drifting.length) return;
    last.current = (last.current + 1) % drifting.length;
    // Once, at the press: the address takes a moment to follow, and the effect below waits for it.
    if (!matches(drifting[last.current]!.step, status, q)) set({ status: "all", q: "" });
    setSought(last.current);
  };
  useEffect(() => {
    if (sought === null) return;
    const found = drifting[sought];
    if (!found) return setSought(null);
    if (!matches(found.step, status, q)) return;
    if (!open[found.stream.id]) return fold(found.stream.id, true);
    // The stream draws its drifting steps in this order, those the filter lets through.
    const nth = drifting.filter((d) => d.stream === found.stream && matches(d.step, status, q)).indexOf(found);
    const row = document.getElementById(found.stream.anchor)?.querySelectorAll(".rp-drifts")[nth];
    if (!row) return;
    setSought(null);
    row.scrollIntoView({ block: "center" });
    row.querySelector<HTMLElement>("a[data-part='title']")?.focus({ preventScroll: true });
  });

  // What the panel is told of the page beside it: it reads its task again after a newer reading, and asks for one after a change.
  const beside = useMemo(() => ({ list, rows: [], asOf: view.asOf, changed }), [list, view.asOf, changed]);
  const linked = shown.flatMap(({ phases }) => phases.flatMap((p) => p.steps.flatMap((s) => (opens(s) ? [s.task!.id] : []))));
  const stay = useListSteps(list, panel.record, linked, JSON.stringify([status, q]), movedTo);
  // By hand: a link to a stream changes the filter, too, and leads to its own place.
  const choose = (to: Parameters<typeof set>[0]) => {
    chosen();
    stay();
    set(to);
  };

  // A link in the task panel to a stream of this roadmap changes the address without a "hashchange": it is noted at the press and
  // followed once the panel is gone. The page's own cards are followed at once, also beside a task.
  const asked = useRef<string | null>(null);
  const follow = (e: MouseEvent) => {
    const a = (e.target as Element).closest("a");
    if (!a?.closest("[data-part='panel']") || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (a.pathname === window.location.pathname && /^#(stream|phase)-/.test(a.hash)) asked.current = a.hash.slice(1);
  };
  useEffect(() => {
    if (panel.record.id || !asked.current) return;
    setTarget(asked.current);
    asked.current = null;
  }, [panel.record.id]);

  const streams = view.streams;
  const cards = (
    <ul className="rp-cards">
      {streams.map((s) => (
        <li key={s.id}>
          <a className="dodd-focus rp-card" href={`#${s.anchor}`} data-finished={s.total > 0 && s.done === s.total ? "" : undefined} onClick={go(s.anchor)}>
            <span className="rp-card-name" aria-hidden={s.error ? undefined : true}>{s.title}</span>
            {s.error ? <Status kind="failed" label="Can't be read" /> : <Progress label={s.title} figure="of" {...barOf(s, view.today, held)} />}
          </a>
        </li>
      ))}
    </ul>
  );
  const unread = view.damaged && !streams.length;
  const closedByHand = view.status === "complete" && view.done < view.total;
  const openSteps = view.total - view.done;
  const trail = view.project
    ? [{ href: "/projects", label: "Projects" }, { href: `/projects/${encodeURIComponent(view.project)}`, label: view.project }]
    : [{ href: "/roadmaps", label: "Roadmaps" }];

  return (
    <>
      <PageTitle inPage title={view.title} trail={trail} />
      <div className="dodd-page dodd-roadmap" data-panel={panel.panel ? "" : undefined} onClickCapture={follow}>
        <div data-part="list">
        <RecordHeader
          level={1}
          record={view.slug}
          title={view.title}
          recordKey={view.project}
          status={ROADMAP_STATUS[view.status] ?? view.status}
          facts={[
            unread ? null : <span key="updated">{view.updated ? <>Updated <Time {...clock} value={view.updated} format="ago" /> · </> : null}{view.total ? `${view.pct}% done` : "No steps yet"}</span>,
            unread || !view.stalledSince ? null : <span key="stalled">No change since <Time {...clock} value={view.stalledSince} format="date" /></span>,
            view.drift ? (
              <Tooltip key="drift" text={driftTip(view.drift)}>
                <Button variant="quiet" className="rp-drift" icon="alert-triangle" aria-label={`${driftWords(view.drift)}. ${driftTip(view.drift)}`} onClick={seek}>
                  {driftWords(view.drift)}
                </Button>
              </Tooltip>
            ) : null,
            closedByHand ? <span key="closed">Closed by hand, {openSteps} {openSteps === 1 ? "step" : "steps"} still open</span> : null,
            view.mission ? <span key="mission" className="rp-one-mission">Mission: <TextLink as={Link} href={view.mission.href} label={view.mission.title} /></span> : null,
            view.unproven ? <span key="proof">{view.unproven} done without proof</span> : null,
          ]}
          aside={view.prLine ? <PullRequestRefresh slug={view.slug} summary={view.prLine} /> : null}
          details={
            view.summary || streams.length > 1 ? (
              <>
                {view.summary ? <p className="rp-summary">{view.summary}</p> : null}
                {streams.length > 1 ? (
                  <nav aria-label="Streams">
                    {phone && streams.length > MANY_STREAMS ? <Disclosure label={`Streams · ${streams.length}`}>{cards}</Disclosure> : (
                      <>
                        <p className="rp-cards-title" aria-hidden="true">Streams</p>
                        {cards}
                      </>
                    )}
                  </nav>
                ) : null}
              </>
            ) : null
          }
        />
        <RegisterToolbar
          label="Filter steps"
          search={<SearchField ref={search} label="Search steps" placeholder={phone ? "Search" : "Search steps"} value={String(values.q)} onChange={(e) => choose({ q: e.target.value })} />}
          filters={[{
            id: "status", label: "Status",
            control: <FilterSelect label="Status" options={STEP_FILTERS} value={status} onChange={(value) => choose({ status: value })} />,
            chips: <ChoiceChips options={STEP_FILTERS} value={status} onValueChange={(value) => choose({ status: value })} />,
          }]}
          active={status !== "open" ? 1 : 0}
          onClear={filtered ? () => choose({ q: "", status: "open" }) : undefined}
          // Said as a list says it. The page shows its own numbers, by stream.
          shown={unread ? undefined : found}
          total={steps}
          countUnseen
          view={unread ? null : <span className="rp-total">{totalWords(streams, openSteps)}</span>}
        />
        <div className="rp-body">
          {failed}
          <TiesNote ties={ties} asOf={view.asOf} sources={TIED} focusAfter={list} />
          {view.partial.length ? <InlineAlert tone="partial" text="Some of this roadmap can't be read" sources={view.partial} onRetry={refresh} retrying={refreshing} focusAfter={list} /> : null}
          <div ref={list} data-part="rows" className="dodd-focus rp-streams" role="group" aria-label="Steps" tabIndex={-1} {...watch}>
            {shown.map(({ stream, phases }) => (
              <section key={stream.id} id={stream.anchor} className="rp-stream" aria-label={stream.title}>
                {stream.error ? (
                  <>
                    <h2 className="rp-stream-title" tabIndex={-1}>{stream.title}</h2>
                    <InlineAlert tone="error" text={`${stream.title} can't be read. ${stream.advice ?? "Correct"} its file, then retry.`} sources={[{ name: stream.title, reason: stream.error }]} onRetry={refresh} retrying={refreshing} focusAfter={list} />
                  </>
                ) : (
                  <>
                    <Disclosure
                      variant="box" level={2} label={stream.title} open={open[stream.id] ?? false} onOpenChange={(to) => fold(stream.id, to)}
                      detail={
                        <span className="rp-head">
                          <span className="rp-count">{stream.done} of {stream.total}</span>
                          <Progress label={stream.title} figure="of" {...barOf(stream, view.today, held)} />
                          {/* Keeps the room of the link, which lies over it: a control can't be inside the header of a fold. */}
                          {stream.mission ? <span className="rp-mission-room" aria-hidden="true">{stream.mission.title}</span> : null}
                        </span>
                      }
                    >
                      {stream.summary ? <p className="rp-summary">{stream.summary}</p> : null}
                      {stream.stale ? <p className="rp-note">Not updated since <Time {...clock} value={stream.stale} format="date" />.</p> : null}
                      {phases.map(({ phase, steps }) => <PhaseRows key={phase.anchor} stream={stream} phase={phase} steps={steps} slug={view.slug} ties={ties.now?.steps} today={view.today} clock={clock} panel={panel} />)}
                      {phases.length ? null : <p className="rp-note">{narrowed ? "No step matches." : stream.total ? "Every step is done." : "No steps yet."}</p>}
                      {stream.next ? <Text html={stream.next} /> : null}
                      <Sections sections={stream.sections} />
                    </Disclosure>
                    {stream.mission ? <span className="rp-mission"><TextLink as={Link} href={stream.mission.href} label={stream.mission.title} /></span> : null}
                  </>
                )}
              </section>
            ))}
            {streams.length && !shown.length ? (
              <EmptyState text="No steps match these filters" action={<Button onClick={() => { set({ q: "", status: "open" }); search.current?.focus(); }}>Clear filters</Button>} />
            ) : null}
            {streams.length || unread ? null : <EmptyState text="This roadmap has no streams yet" />}
          </div>
          <Sections sections={view.sections} />
        </div>
        </div>
        {panel.panel ? <div data-part="panel"><ListContext.Provider value={beside}>{panel.panel}</ListContext.Provider></div> : null}
      </div>
    </>
  );
}
