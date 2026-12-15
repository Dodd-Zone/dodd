"use client";

// Today (frame 0111; phone 0151; docs/dashboard.md, "Today").
//
//   Needs you        what waits on you: questions, broken jobs, reviews,
//                    investigations (lib/data/today-side.ts, the "need" tab), as
//                    one list. A short question is answered here in one tap with
//                    a 5-second Undo (Q91, components/today/AnswerUndo.tsx); a
//                    longer one opens in a sheet first. Agents and Dodd fold under it.
//   Open agenda      the user's open tasks with a switch (All open, Planned today,
//                    Overdue, Blocked; lib/data/today-agenda.ts). Now (the task to
//                    start with, and live sessions) and the week in one line sit
//                    at its top. The weekly plan itself is Tasks > Week.
//   Right column     Session continuity and Workspace (server-rendered).
//   Phone            one column, with a row of jump chips (Q98) under the title.
//
// A task opens in the same inspector as Tasks (TaskDetail, as a sheet), kept in
// the address as ?task=; a question's sheet as ?question=. Both are written with
// the browser's own history (useDetailParam shallow): a router.push from "/" to
// "/?…" never commits (known issue). j and k move between agenda rows.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useAttentionRunner } from "@/components/shell/AttentionActions";
import type { AttentionAction } from "@/lib/attention-actions";
import { Icon, type IconName } from "@/components/ui/Icon";
import { DueBadge, PriorityBadge, StateBadge } from "@/components/ui/Badges";
import { PageHeading } from "@/components/ui/PageFrame";
import { TaskDetail } from "@/components/tasks/TaskDetail";
import type { DashboardTaskChip } from "@dodd/core-lib/dashboard-table";
import { useModalFocus } from "@/lib/use-modal-focus";
import { useDetailParam } from "@/lib/use-detail-param";
import { ApiError, patchTask, type ProjectChoice, type TaskPriorityDef, type TaskStatusDef } from "@/lib/tasks-client";
import type { PlanTask, WorkPlan } from "@/lib/data/today-plan";
import type { SideGroup, SideRow, SideTab } from "@/lib/data/today-side";
import { buildAgenda, type AgendaView } from "@/lib/data/today-agenda";
import { answersOf, decisionIdOf, isShortAnswer } from "@/lib/today-answer";
import { AnswerProvider, AnswerStatus, useAnswers } from "@/components/today/AnswerUndo";
import { RecordTitle } from "@/components/shell/RecordTitle";
import { focusWithin, singleKeyAllowed, stepAgenda } from "@/lib/shortcuts";

export interface TodayMeta {
  projects: ProjectChoice[];
  labels: string[];
  statuses: TaskStatusDef[];
  priorities: TaskPriorityDef[];
  /** Chips installed packages add, by task id (task detail shows them). */
  chips?: Record<string, DashboardTaskChip[]>;
}

/**
 * Needs you shows its first four rows, two on a short laptop so the first agenda action stays in reach
 * (1280x720, 1366x768). CSS applies the cut (today.css, same query) so the server's first paint already
 * has the right count; the script only reads it to unfold a held answer below the cut.
 */
const SHORT_DESKTOP = "(min-width: 1024px) and (max-height: 820px)";
const NEED_ROWS = 4;
const NEED_ROWS_SHORT = 2;
/** Rows of an Agents or Dodd group before "Show N more". */
const CAP_SIDE = 3;

/** Weekday, date and time. */
function TodayDate() {
  // The date is there from the first paint; the time follows once the browser's
  // clock is read, so the server and the browser never disagree about the zone.
  const day = () => new Date().toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
  const [text, setText] = useState(day);
  useEffect(() => {
    setText(`${day()} · ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false })}`);
  }, []);
  return <span suppressHydrationWarning>{text}</span>;
}

/** "Dec 7" from an ISO date, in UTC so the server and the browser agree. */
const shortDate = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

// ---------------------------------------------------------------- small parts

function Proj({ t }: { t: PlanTask }) {
  if (!t.project) return null;
  return (
    <span className="td-proj" style={{ ["--c" as string]: t.project.color ?? undefined }} title={t.project.name}>
      {t.project.name}
    </span>
  );
}

function Meter({ t }: { t: PlanTask }) {
  if (!t.checklist) return null;
  const { done, total } = t.checklist;
  return (
    <span className="td-meter" title={`Checklist ${done} of ${total}`}>
      <span className="bar">
        <i style={{ width: `${Math.round((done / total) * 100)}%` }} />
      </span>
      {done}/{total}
    </span>
  );
}

/** The one thing true about a task right now: a live session, a question, an agent. */
function Signal({ t }: { t: PlanTask }) {
  if (t.live)
    return (
      <span className="td-sig" data-tone="ok">
        <Icon name="bot" size={13} /> Claude session{t.live.branch ? ` on ${t.live.branch}` : " working"}
      </span>
    );
  if (t.signal?.kind === "question")
    return (
      <span className="td-sig" data-tone={/merged/i.test(t.signal.text) ? "ok" : "warn"} title={t.signal.text}>
        <Icon name={/merged/i.test(t.signal.text) ? "success" : "info"} size={13} /> {t.signal.text}
      </span>
    );
  if (t.signal?.kind === "agent")
    return (
      <span className="td-sig">
        <Icon name="bot" size={13} /> {t.signal.text}
      </span>
    );
  return null;
}

function Prio({ t }: { t: PlanTask }) {
  return <PriorityBadge id={t.priority} rank={t.priorityRank} tone={t.priorityTone} />;
}

/** The right side of a row: when it is due, or its state. */
function When({ t, today }: { t: PlanTask; today: string }) {
  if (t.bucket === "blocked" || t.bucket === "waiting") return <StateBadge state={t.bucket} title={t.waitingOn ? `waiting on ${t.waitingOn}` : undefined} />;
  if (!t.due && t.live) return <StateBadge state="live" />;
  if (!t.due && t.bucket === "doing") return <StateBadge state="doing" />;
  return <DueBadge due={t.due} today={today} scheduled={t.scheduled} showNone compact />;
}

/** Owner, planned day and deadline, as the frame's mono line. */
function Facts({ t }: { t: PlanTask }) {
  return (
    <span className="td-facts-line">
      {t.owner === "ai" ? "AI" : "Me"}
      {t.scheduled ? ` · Planned ${shortDate(t.scheduled)}` : " · Unscheduled"}
      {t.due ? ` · Due ${shortDate(t.due)}${t.daysLate ? ` (${t.daysLate}d late)` : ""}` : ""}
      {t.waitingOn ? ` · waiting on ${t.waitingOn}` : ""}
    </span>
  );
}

/** Attention-style buttons (posts and links), small, the primary first. */
function ActionButtons({ actions, primary = true }: { actions: AttentionAction[]; primary?: boolean }) {
  const runner = useAttentionRunner(actions);
  if (runner.asking !== null) {
    const a = actions[runner.asking];
    return (
      <form
        className="td-ask"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          runner.submit();
        }}
      >
        <input value={runner.text} onChange={(e) => runner.setText(e.target.value)} placeholder={a.input?.placeholder} aria-label={a.input?.placeholder} autoFocus />
        <button type="submit" className="s-btn" data-size="sm" data-variant="primary" disabled={runner.busy !== null || !runner.text.trim()}>
          Send
        </button>
        <button type="button" className="s-btn" data-size="sm" data-variant="ghost" onClick={runner.cancel}>
          Cancel
        </button>
      </form>
    );
  }
  return (
    <>
      {actions.map((a, i) => {
        const variant = i === 0 && primary && a.href ? "open" : a.tone === "danger" ? "danger" : i > 1 ? "ghost" : undefined;
        return a.href ? (
          <Link key={a.label} href={a.href} className="s-btn" data-size="sm" data-variant={variant} onClick={(e) => e.stopPropagation()}>
            {a.label}
          </Link>
        ) : (
          <button
            key={a.label}
            type="button"
            className="s-btn"
            data-size="sm"
            data-variant={variant}
            disabled={runner.busy !== null}
            aria-busy={runner.busy === i || undefined}
            onClick={(e) => {
              e.stopPropagation();
              runner.press(i);
            }}
          >
            {runner.busy === i ? `${a.label}…` : a.label}
          </button>
        );
      })}
      {runner.error ? (
        <span className="td-error" role="alert">
          {runner.error}
        </span>
      ) : null}
    </>
  );
}

/** A question's buttons: its short answers (one tap, then Undo), else one button that opens it in the sheet. */
function AnswerButtons({ actions, onOpenQuestion, more = false }: { actions: AttentionAction[]; onOpenQuestion: (id: string) => void; /** Also offer the sheet (Other..., Dismiss). */ more?: boolean }) {
  const answers = useAnswers();
  const id = decisionIdOf(actions);
  const options = answersOf(actions);
  if (!id) return <ActionButtons actions={actions} />;
  const status = <AnswerStatus id={id} />;
  const s = answers.stateOf(id);
  if (s && s.kind !== "error") return status;
  const stop = (fn: () => void) => (e: React.MouseEvent) => {
    e.stopPropagation();
    fn();
  };
  const short = isShortAnswer(options.map((o) => o.label));
  return (
    <>
      {short ? (
        <>
          {options.map((a, i) => (
            <button key={a.label} type="button" className="s-btn td-opt" data-size="sm" onClick={stop(() => answers.answer(id, a))}>
              {a.label}
            </button>
          ))}
          {more && actions.length > options.length ? (
            <button type="button" className="s-btn" data-size="sm" data-variant="ghost" onClick={stop(() => onOpenQuestion(id))}>
              More…
            </button>
          ) : null}
        </>
      ) : (
        <button type="button" className="s-btn" data-size="sm" data-variant="open" onClick={stop(() => onOpenQuestion(id))}>
          {options.length} options · Answer…
        </button>
      )}
      {s?.kind === "error" ? (
        <span className="td-error" role="alert">
          {s.message}
        </span>
      ) : null}
    </>
  );
}

/** Move to the first active status or close the task, with ifUpdated. */
function useTaskMoves(meta: TodayMeta) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ id: string; text: string } | null>(null);
  const active = meta.statuses.find((s) => s.category === "active");
  const closed = meta.statuses.find((s) => s.id === "done")?.id ?? meta.statuses.find((s) => s.category === "closed")?.id;
  async function move(t: PlanTask, status: string | undefined) {
    if (!status || busy) return;
    setBusy(t.id);
    setError(null);
    try {
      await patchTask(t.id, { status }, t.updated);
      router.refresh();
    } catch (e) {
      setError({ id: t.id, text: e instanceof ApiError && e.status === 409 ? "It changed meanwhile; refresh and try again." : (e as Error).message });
    } finally {
      setBusy(null);
    }
  }
  return { busy, error, active, start: (t: PlanTask) => move(t, active?.id), done: (t: PlanTask) => move(t, closed), canDone: Boolean(closed) };
}
type Moves = ReturnType<typeof useTaskMoves>;

const stuck = (t: PlanTask) => t.bucket === "waiting" || t.bucket === "blocked";

function MarkActive({ t, moves, small }: { t: PlanTask; moves: Moves; small?: boolean }) {
  if (t.started || t.bucket === "doing" || !moves.active) return null;
  return (
    <>
      <button
        type="button"
        className="s-btn"
        data-size={small ? "sm" : undefined}
        data-variant="primary"
        disabled={moves.busy === t.id}
        onClick={(e) => {
          e.stopPropagation();
          void moves.start(t);
        }}
      >
        Mark as {moves.active.label}
      </button>
      {t.owner === "ai" ? <span className="t-meta td-status-note">Changes task status only</span> : null}
    </>
  );
}

/** Show a pending question's answers in place of the task actions. */
function RowActions({ t, moves, onOpen, onOpenQuestion }: { t: PlanTask; moves: Moves; onOpen: () => void; onOpenQuestion: (id: string) => void }) {
  if (t.signal?.kind === "question") return <AnswerButtons actions={t.signal.actions} onOpenQuestion={onOpenQuestion} />;
  const stop = (fn: () => void) => (e: React.MouseEvent) => {
    e.stopPropagation();
    fn();
  };
  const busy = moves.busy === t.id;
  return (
    <>
      {!stuck(t) ? <MarkActive t={t} moves={moves} small /> : null}
      <button type="button" className="s-btn" data-size="sm" onClick={stop(onOpen)}>
        {t.due ? "Reschedule" : "Open"}
      </button>
      {moves.canDone ? (
        <button type="button" className="s-btn" data-size="sm" data-variant="ghost" disabled={busy} onClick={stop(() => void moves.done(t))}>
          Done
        </button>
      ) : null}
    </>
  );
}

function TaskRow({ t, today, selected, moves, onOpen, onOpenQuestion, rowRef }: { t: PlanTask; today: string; selected: boolean; moves: Moves; onOpen: () => void; onOpenQuestion: (id: string) => void; rowRef: (el: HTMLDivElement | null) => void }) {
  const err = moves.error?.id === t.id ? moves.error.text : null;
  return (
    <div
      ref={rowRef}
      className="td-row"
      // A group, not a button: it holds its own buttons, and a button holding buttons is not operable by a screen reader.
      role="group"
      aria-label={`${t.ref} ${t.title}`}
      tabIndex={0}
      data-selected={selected || undefined}
      data-row={t.id}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === "Enter" && e.target === e.currentTarget) {
          e.preventDefault();
          onOpen();
        }
      }}
    >
      <span className="id">{t.ref}</span>
      <span className="pr">
        <Prio t={t} />
      </span>
      <span className="tt" title={t.title}>
        {t.title}
      </span>
      <span className="end">
        <Meter t={t} />
        <When t={t} today={today} />
      </span>
      <span className="l2">
        <Proj t={t} />
        <Facts t={t} />
        {t.estimate ? <span className="mono">{t.estimate}</span> : null}
        {err ? <span className="td-error">{err}</span> : <Signal t={t} />}
      </span>
      <span className="acts-row">
        <RowActions t={t} moves={moves} onOpen={onOpen} onOpenQuestion={onOpenQuestion} />
      </span>
    </div>
  );
}

// ---------------------------------------------------------------- Now (in the agenda)

function Now({ plan, queue, moves, onOpen, onOpenQuestion }: { plan: WorkPlan; queue: PlanTask[]; moves: Moves; onOpen: (id: string) => void; onOpenQuestion: (id: string) => void }) {
  const [skip, setSkip] = useState(0);
  const t = queue[Math.min(skip, Math.max(0, queue.length - 1))];
  const live = plan.live;
  return (
    <div className="td-now" id="td-now" aria-label="Now">
      {t ? (
        <>
          <div className="td-now-top">
            <span className="td-now-tag">
              <Icon name="play" size={12} /> Now · {t.bucket === "overdue" ? `most overdue${t.priority ? `, ${t.priority}` : ""}` : t.bucket === "doing" ? "already started" : t.step === 1 ? "deadline within a week" : "next in order"}
            </span>
            <span className="td-now-ref">
              {t.ref}
              {t.project ? ` · ${t.project.name}` : ""}
            </span>
          </div>
          <h3>
            <button type="button" onClick={() => onOpen(t.id)}>
              {t.title}
            </button>
          </h3>
          <div className="td-meta">
            <Facts t={t} />
            <When t={t} today={plan.today} />
            <Prio t={t} />
            <Meter t={t} />
            <Signal t={t} />
          </div>
          <div className="td-actions">
            {t.signal?.kind === "question" ? (
              <AnswerButtons actions={t.signal.actions} onOpenQuestion={onOpenQuestion} />
            ) : (
              <>
                <MarkActive t={t} moves={moves} />
                <button type="button" className="s-btn" onClick={() => onOpen(t.id)}>
                  {t.due ? "Reschedule" : "Open"}
                </button>
              </>
            )}
            {queue.length > 1 ? (
              <button type="button" className="s-btn" data-variant="ghost" onClick={() => setSkip((s) => (s + 1) % queue.length)}>
                Skip
              </button>
            ) : null}
          </div>
        </>
      ) : (
        <p className="td-now-empty">
          <Icon name="success" size={12} /> Nothing is late, started or waiting to be picked up. Capture what is on your mind, or open Tasks for what comes later.
        </p>
      )}
      <p className="td-running">
        <span className="s-dot" data-tone={live.length ? "ok" : undefined} data-hollow={live.length ? undefined : "true"} />
        {live.length ? (
          <>
            {live.length} Claude {live.length === 1 ? "session" : "sessions"} on tasks:{" "}
            {live.map((x, i) => (
              <span key={x.id}>
                {i ? ", " : ""}
                <button type="button" className="td-link" onClick={() => onOpen(x.id)}>
                  {x.ref}
                </button>
                {x.live?.branch ? ` on ${x.live.branch}` : ""}
              </span>
            ))}
          </>
        ) : (
          "No Claude session is working on a task right now."
        )}
      </p>
    </div>
  );
}

// ---------------------------------------------------------------- Open agenda

function Agenda({ plan, moves, onOpen, onOpenQuestion }: { plan: WorkPlan; moves: Moves; onOpen: (id: string) => void; onOpenQuestion: (id: string) => void }) {
  const agenda = useMemo(() => buildAgenda(plan), [plan]);
  const [view, setView] = useState<AgendaView>("all");
  const [sel, setSel] = useState(-1);
  const rows = useRef<(HTMLDivElement | null)[]>([]);
  const agendaRef = useRef<HTMLElement | null>(null);
  const groups = agenda.groups[view];
  const h = plan.horizon;
  const todayCount = h.days.find((d) => d.today)?.tasks.length ?? 0;
  const ahead = h.days.filter((d) => !d.today).reduce((n, d) => n + d.tasks.length, 0);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (document.querySelector('[aria-modal="true"]') || !singleKeyAllowed(e)) return;
      // j and k move through the agenda only while focus is in it (WCAG 2.1.4); Tab into a row to start.
      if (!focusWithin(agendaRef.current, document.activeElement)) return;
      if (e.key === "j" || e.key === "k") {
        e.preventDefault();
        // Over the rows that are shown (a closed group's rows keep their boxes but cannot take focus), from the row that
        // has focus: a Tab or a click moves focus without touching `sel`.
        const shown = rows.current.map((r) => ({ visible: !!r && r.getClientRects().length > 0 && !r.closest("details:not([open])"), focused: !!r && r.contains(document.activeElement) }));
        const to = stepAgenda(shown, sel, e.key === "j" ? 1 : -1);
        if (to === null) return;
        rows.current[to]?.focus();
        setSel(to);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sel]);

  let i = -1;
  const row = (t: PlanTask) => {
    i += 1;
    const k = i;
    return (
      <TaskRow
        key={t.id}
        t={t}
        today={plan.today}
        selected={k === sel}
        moves={moves}
        onOpenQuestion={onOpenQuestion}
        onOpen={() => {
          setSel(k);
          onOpen(t.id);
        }}
        rowRef={(el) => {
          rows.current[k] = el;
        }}
      />
    );
  };

  return (
    <section ref={agendaRef} className="s-section td-agenda" id="td-agenda" aria-labelledby="td-agenda-h">
      <header className="s-section-head">
        <h2 id="td-agenda-h" className="t-label">
          Open agenda
        </h2>
        <div className="td-seg" role="group" aria-label="Agenda view">
          {agenda.views.map((v) => (
            <button key={v.id} type="button" aria-pressed={v.id === view} onClick={() => { setView(v.id); setSel(-1); }}>
              {v.label} ({v.count})
            </button>
          ))}
        </div>
        <span className="p-spacer" />
        <Link className="a-link t-meta" href="/tasks">
          Open Tasks ({plan.openTotal}) →
        </Link>
      </header>
      <p className="td-weekline">
        <span>This week, to {shortDate(h.windowEnd)}:</span>
        <span data-tone={h.overdue.length ? "danger" : undefined}>{h.overdue.length} overdue</span>
        <span>{todayCount} today</span>
        <span>{ahead} later this week</span>
        {h.later.length ? <span>{h.later.length} dated after</span> : null}
        <Link className="a-link" href="/tasks?view=week">
          Weekly plan
        </Link>
      </p>
      {view === "all" ? <Now plan={plan} queue={agenda.nowQueue} moves={moves} onOpen={onOpen} onOpenQuestion={onOpenQuestion} /> : null}
      {groups.length ? (
        groups.map((g) =>
          g.folded ? (
            <details key={g.id} className="td-group" data-group={g.id}>
              <summary>
                {g.title} · {g.tasks.length}
                {g.detail ? <span className="t-meta"> · {g.detail}</span> : null}
              </summary>
              <div className="td-rows">{g.tasks.map(row)}</div>
            </details>
          ) : (
            <div key={g.id} className="td-group" data-group={g.id}>
              <h3 className="td-group-h">
                {g.title} · {g.tasks.length}
                {g.detail ? <span className="t-meta"> · {g.detail}</span> : null}
              </h3>
              <div className="td-rows">{g.tasks.map(row)}</div>
            </div>
          ),
        )
      ) : view === "all" && (agenda.omitted || !agenda.now) ? null : ( // with no "now" task its card already says nothing is open
        <p className="td-pi-empty">{view === "all" ? "Nothing else is open." : `No ${agenda.views.find((v) => v.id === view)?.label.toLowerCase()} tasks.`}</p>
      )}
      {view === "all" && agenda.omitted ? (
        <p className="td-weekline" data-omitted={agenda.omitted.count}>
          <span>{agenda.omitted.text}</span>
          <Link className="a-link" href={agenda.omitted.href}>
            View all {plan.openTotal} open tasks
          </Link>
        </p>
      ) : null}
    </section>
  );
}

// ---------------------------------------------------------------- Needs you

const KIND: Record<string, { word: string; tone: string }> = {
  broken: { word: "Broken", tone: "danger" },
  decide: { word: "Question", tone: "warn" },
  review: { word: "Review", tone: "accent" },
  investigations: { word: "Investigation", tone: "none" },
  other: { word: "From a module", tone: "none" },
};

function NeedRow({ r, group, onOpen, onOpenQuestion }: { r: SideRow; group: string; onOpen: (id: string) => void; onOpenQuestion: (id: string) => void }) {
  const kind = KIND[group] ?? KIND.other;
  const qid = group === "decide" ? decisionIdOf(r.actions) : null;
  return (
    <div className="td-need" data-kind={group} data-tone={r.tone}>
      <div className="td-need-main">
        <div className="td-need-tag">
          <span className="td-kind" data-tone={kind.tone}>
            {kind.word}
          </span>
          {qid ? <span>{qid}</span> : null}
          {r.age ? <span>{r.age}</span> : null}
        </div>
        <div className="td-need-t">
          {r.task ? (
            <button type="button" onClick={() => onOpen(r.task as string)}>
              {r.title}
            </button>
          ) : (
            r.title
          )}
        </div>
        {r.sub ? <div className="td-need-sub">{r.sub}</div> : null}
      </div>
      {r.actions.length ? (
        <div className="td-need-acts">
          {qid ? <AnswerButtons actions={r.actions} onOpenQuestion={onOpenQuestion} more /> : <ActionButtons actions={r.actions} primary={r.always === true} />}
        </div>
      ) : null}
    </div>
  );
}

/** The Review queue's own count (the rail's number): null when it could not be counted, partial when it is "at least". */
type ReviewQueue = { count: number | null; partial: boolean } | null;

function NeedsYou({ tab, review, onOpen, onOpenQuestion, children }: { tab: SideTab | undefined; review: ReviewQueue; onOpen: (id: string) => void; onOpenQuestion: (id: string) => void; /** Agents and Dodd, folded. */ children: ReactNode }) {
  const groups = tab?.groups ?? [];
  const rows = groups.filter((g) => g.rows.length).flatMap((g) => g.rows.map((r) => ({ r, group: g.id })));
  const calm = groups.find((g) => g.id === "broken" && !g.rows.length);
  const rest = rows.slice(NEED_ROWS);
  const restShort = rows.slice(NEED_ROWS_SHORT);
  // An answer held or being sent from the sheet stays in view with its Undo, even when its row is below the fold.
  const answers = useAnswers();
  const lastBusy = rows.reduce((at, { r }, i) => {
    const id = decisionIdOf(r.actions);
    return id && answers.stateOf(id) !== null ? i : at;
  }, -1);
  // Opened, never closed, from here: Undo puts the buttons back in the same unfolded place.
  const also = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const cut = window.matchMedia(SHORT_DESKTOP).matches ? NEED_ROWS_SHORT : NEED_ROWS;
    if (lastBusy >= cut && also.current) also.current.open = true;
  }, [lastBusy]);
  return (
    <section className="s-section td-needs" id="td-need" aria-labelledby="td-need-h">
      <header className="s-section-head">
        <h2 id="td-need-h" className="t-label">
          Needs you
        </h2>
        {rows.length ? (
          <span className="td-kind" data-tone="warn">
            {rows.length} waiting
          </span>
        ) : null}
      </header>
      {rows.length ? (
        <div className="td-need-list">
          {rows.map(({ r, group }) => (
            <NeedRow key={r.id} r={r} group={group} onOpen={onOpen} onOpenQuestion={onOpenQuestion} />
          ))}
        </div>
      ) : (
        <p className="td-pi-empty">Nothing waits on you: no question, review or investigation is open.</p>
      )}
      {restShort.length ? (
        // Opening it shows every row above; with four or fewer rows it is only there on a short laptop.
        <details className="td-also" data-short-only={rest.length ? undefined : ""} ref={also}>
          <summary>
            <span className="td-also-line">
              <span className="td-also-tall">Also waiting ({rest.length}): {rest.map(({ r }) => r.title).join(" · ")}</span>
              <span className="td-also-short">Also waiting ({restShort.length}): {restShort.map(({ r }) => r.title).join(" · ")}</span>
            </span>
            <span className="td-also-open">
              <span className="td-also-tall">Also waiting ({rest.length})</span>
              <span className="td-also-short">Also waiting ({restShort.length})</span>
            </span>
            <span className="a-link td-also-all">Show all {rows.length}</span>
          </summary>
        </details>
      ) : null}
      {calm?.empty ? <p className="td-calm">{calm.empty}</p> : null}
      {/* Review is a different list (approvals and decision requests), so its link sits outside this one, named, with its own count. */}
      <p className="td-review-link">
        <Link className="a-link t-meta" href="/review">
          Review changes and requests{review?.count != null ? ` (${review.count}${review.partial ? "+" : ""})` : ""} →
        </Link>
      </p>
      <div className="td-folds">{children}</div>
    </section>
  );
}

/** A side-panel row (Agents, Dodd). */
function Row({ r, onOpen }: { r: SideRow; onOpen: (id: string) => void }) {
  return (
    <div className="td-pi" data-always={r.always || undefined}>
      <span className="td-pi-ic" data-tone={r.tone}>
        <Icon name={r.icon as IconName} size={14} />
      </span>
      <div>
        <div className="td-pi-t">
          {r.task ? (
            <button type="button" onClick={() => onOpen(r.task as string)}>
              {r.title}
            </button>
          ) : (
            r.title
          )}
        </div>
        <div className="td-pi-sub">{r.sub}</div>
        {r.expand?.length ? (
          <details className="td-pi-more">
            <summary>Show {r.expand.length}</summary>
            <ul>
              {r.expand.map((e, i) => (
                <li key={i}>{e}</li>
              ))}
            </ul>
          </details>
        ) : null}
        {r.actions.length ? (
          <div className="td-pi-acts">
            <ActionButtons actions={r.actions} primary={r.always === true} />
          </div>
        ) : null}
      </div>
      {r.age ? <span className="td-pi-age">{r.age}</span> : <span />}
    </div>
  );
}

function Groups({ groups, onOpen }: { groups: SideGroup[]; onOpen: (id: string) => void }) {
  return (
    <>
      {groups.map((g) => (
        <div key={g.id} className="td-pg">
          <div className="td-pg-head">
            <span className="td-pg-t">{g.title}</span>
            {g.rows.length ? <span className="s-count">{g.rows.length}</span> : null}
            {g.why ? <span className="td-pg-why">{g.why}</span> : null}
          </div>
          {g.rows.length ? (
            <>
              {g.rows.slice(0, CAP_SIDE).map((r) => (
                <Row key={r.id} r={r} onOpen={onOpen} />
              ))}
              {g.rows.length > CAP_SIDE ? (
                <details className="td-pg-more">
                  <summary>
                    <span className="more">Show {g.rows.length - CAP_SIDE} more</span>
                    <span className="less">Show fewer</span>
                  </summary>
                  {g.rows.slice(CAP_SIDE).map((r) => (
                    <Row key={r.id} r={r} onOpen={onOpen} />
                  ))}
                </details>
              ) : null}
            </>
          ) : (
            <p className="td-pi-empty">{g.empty ?? "Nothing here."}</p>
          )}
        </div>
      ))}
    </>
  );
}

/** Agents and Dodd: what the old side panel's other tabs held, folded under Needs you. */
function MoreTabs({ tabs, onOpen }: { tabs: SideTab[]; onOpen: (id: string) => void }) {
  return (
    <>
      {tabs.map((t) => (
        <details key={t.id} className="td-fold" data-tab={t.id}>
          <summary>
            <span>{t.label}</span>
            <span className="s-count" data-tone={t.tone === "none" ? undefined : t.tone}>
              {t.count}
            </span>
            <span className="td-pg-caret">
              <Icon name="chevron" size={12} />
            </span>
          </summary>
          <div className="td-fold-body">{t.groups.length ? <Groups groups={t.groups} onOpen={onOpen} /> : <p className="td-pi-empty">Nothing here.</p>}</div>
        </details>
      ))}
    </>
  );
}

// ---------------------------------------------------------------- the question sheet

function QuestionSheet({ row, onClose }: { row: SideRow; onClose: () => void }) {
  const ref = useModalFocus<HTMLDivElement>(true, onClose);
  const answers = useAnswers();
  const id = decisionIdOf(row.actions) as string;
  const options = answersOf(row.actions);
  const rest = row.actions.filter((a) => !options.includes(a));
  return (
    <div className="td-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} className="td-dialog td-qsheet" role="dialog" aria-modal="true" aria-labelledby="td-q-h">
        <div className="td-dialog-head">
          <span className="td-kind" data-tone="warn">
            Question
          </span>
          <span className="t-meta">{id}</span>
          <span className="p-spacer" />
          <button type="button" className="s-btn" data-size="sm" data-variant="ghost" onClick={onClose} aria-label="Close">
            <Icon name="x" size={12} /> Esc
          </button>
        </div>
        <h2 id="td-q-h" className="td-q-title">
          {row.title}
        </h2>
        {row.sub ? <p className="t-meta">{row.sub}</p> : null}
        <div className="td-q-opts">
          {options.map((a, i) => (
            <button
              key={a.label}
              type="button"
              className="s-btn td-q-opt"
              onClick={() => {
                answers.answer(id, a);
                onClose();
              }}
            >
              <span className="t-mono">{String.fromCharCode(65 + i)}</span> {a.label}
            </button>
          ))}
        </div>
        <p className="t-meta td-q-note">An answer is sent after 5 seconds; Undo on Today takes it back until then.</p>
        {rest.length ? (
          <div className="td-pi-acts">
            <ActionButtons actions={rest} primary={false} />
          </div>
        ) : null}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- the page

function TodayBody({
  plan,
  side,
  meta,
  note,
  review = null,
  continuity,
  workspace,
  children,
}: {
  plan: WorkPlan | null;
  side: SideTab[];
  meta: TodayMeta;
  note?: { text: string; tone: "warn" | "muted" } | null;
  review?: ReviewQueue;
  continuity: ReactNode;
  workspace: ReactNode;
  children: ReactNode;
}) {
  const moves = useTaskMoves(meta);
  const router = useRouter();
  const detail = useDetailParam("task", { shallow: true });
  const question = useDetailParam("question", { shallow: true });
  const open = detail.value;
  const need = side.find((t) => t.id === "need");
  const others = side.filter((t) => t.id !== "need");
  const questionRows = useMemo(() => (need?.groups ?? []).flatMap((g) => g.rows).filter((r) => decisionIdOf(r.actions)), [need]);
  const sheetRow = question.value ? questionRows.find((r) => decisionIdOf(r.actions) === question.value) : undefined;
  const openTask = (id: string) => detail.open(id);
  const openQuestion = (id: string) => question.open(id);
  const needCount = need?.count ?? 0;

  return (
    <div className="today">
      <RecordTitle />
      <PageHeading
        title="Today"
        sub={
          <>
            <TodayDate />
            {plan ? ` · ${plan.openTotal} open ${plan.openTotal === 1 ? "task" : "tasks"}` : ""} · {needCount} need you
          </>
        }
      />
      <nav className="td-jump" aria-label="Jump to">
        {[
          { id: "td-need", label: "Needs you", n: needCount },
          ...(plan ? [{ id: "td-now", label: "Now" }, { id: "td-agenda", label: "Agenda", n: plan.openTotal }] : []),
          { id: "td-cont", label: "Sessions" },
        ].map((c) => (
          <a
            key={c.id}
            href={`#${c.id}`}
            onClick={(e) => {
              // Scroll inside the page; the address and the router stay as they are.
              e.preventDefault();
              document.getElementById(c.id)?.scrollIntoView({ block: "start", behavior: "smooth" });
            }}
          >
            {c.label}
            {"n" in c && c.n !== undefined ? <b>{c.n}</b> : null}
          </a>
        ))}
      </nav>
      {note ? (
        <p className="today-note" data-tone={note.tone}>
          {note.text}
        </p>
      ) : null}

      {/* DOM order is the reading and Tab order: Needs you, the agenda, then sessions and the workspace. A wide screen places the last two in a right column (today.css). */}
      <div className="td-cols">
        <div className="td-main">
          <NeedsYou tab={need} review={review} onOpen={openTask} onOpenQuestion={openQuestion}>
            <MoreTabs tabs={others} onOpen={openTask} />
          </NeedsYou>
          {plan ? (
            <Agenda plan={plan} moves={moves} onOpen={openTask} onOpenQuestion={openQuestion} />
          ) : (
            <p className="today-note" data-tone="warn">
              Your tasks could not be read, so the agenda is missing.
            </p>
          )}
        </div>
        <div className="td-aside">
          {continuity}
          {workspace}
        </div>
      </div>
      <details className="fold fold-sources">
        <summary>Sources</summary>
        {children}
      </details>

      {open ? (
        <TaskDetail key={open} id={open} initial={null} projects={meta.projects} chips={meta.chips?.[open]} labels={meta.labels} statuses={meta.statuses} priorities={meta.priorities} onClose={detail.close} onChanged={() => router.refresh()} open overlay />
      ) : null}
      {sheetRow ? <QuestionSheet key={question.value} row={sheetRow} onClose={question.close} /> : null}
    </div>
  );
}

export function TodayView(props: {
  plan: WorkPlan | null;
  side: SideTab[];
  meta: TodayMeta;
  /** What could not be read. */
  note?: { text: string; tone: "warn" | "muted" } | null;
  /** The Review queue's count, for the link to it under Needs you. */
  review?: ReviewQueue;
  /** How many rail entries have a number key (kept for the shell's keys). */
  pageKeys: number;
  /** Session continuity, rendered on the server (it reads the harnesses' sessions). */
  continuity: ReactNode;
  /** Workspace counts and projects, rendered on the server. */
  workspace: ReactNode;
  /** The Sources band, rendered on the server. */
  children: ReactNode;
}) {
  // Every question the page lists (Needs you and the agenda's rows): the answer path checks an unload send against it.
  const listed = useMemo(() => {
    const ids = new Set<string>();
    for (const g of props.side.find((t) => t.id === "need")?.groups ?? []) for (const r of g.rows) { const id = decisionIdOf(r.actions); if (id) ids.add(id); }
    for (const t of props.plan ? [...props.plan.overdue, ...props.plan.doing, ...props.plan.open, ...props.plan.stuck] : []) { const id = t.signal?.kind === "question" ? decisionIdOf(t.signal.actions) : null; if (id) ids.add(id); }
    return ids;
  }, [props.side, props.plan]);
  return (
    <AnswerProvider listed={listed}>
      <TodayBody {...props} />
    </AnswerProvider>
  );
}
