"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import type {
  ResolvedRoadmap,
  ResolvedRoadmapItem,
  ResolvedRoadmapStream,
  RoadmapCustomSection,
  RoadmapItemStatus,
  StatusCounts,
} from "@dodd/roadmaps/types";
import { tallyWaiting, waitingText, type WaitingTally } from "@dodd/roadmaps/waiting";
import type { ProjectChoice, TaskPriorityDef, TaskStatusDef } from "@/lib/tasks-client";
import { Icon } from "@/components/ui/Icon";
import { PageHeading } from "@/components/ui/PageFrame";
import { EmptyBlock } from "@/components/ui/StateBlocks";
import { TaskDetail } from "@/components/tasks/TaskDetail";
import type { DashboardTaskChip } from "@dodd/core-lib/dashboard-table";
import { useDetailParam } from "@/lib/use-detail-param";
import { missionSlugOf } from "@/lib/mission-checkpoints";
import { answerBody, answerOutcome, newRequestId } from "@/lib/decision-answer";
import { TaskChip, safeHref, shortLink } from "./TaskChip";
import { RoadmapLive, useRoadmapLive } from "./RoadmapLive";
import { CompletionBar } from "./CompletionBar";
import { RoadmapStatusBadge } from "./RoadmapStatusBadge";
import { StatusTag } from "@/components/ui/StatusTag";

export interface RoadmapTaskMeta {
  projects: ProjectChoice[];
  labels: string[];
  statuses: TaskStatusDef[];
  priorities: TaskPriorityDef[];
  /** Chips installed packages add, by task id (task detail shows them). */
  chips?: Record<string, DashboardTaskChip[]>;
}

const STATUS_ORDER: RoadmapItemStatus[] = ["doing", "waiting", "blocked", "todo", "done"];
/** The summary card reads done first, as frame 0104 and the list cards do. */
const SUMMARY_ORDER: RoadmapItemStatus[] = ["done", "doing", "waiting", "blocked", "todo"];
const STATUS_META: Record<RoadmapItemStatus, { label: string }> = {
  done: { label: "Done" },
  doing: { label: "Doing" },
  waiting: { label: "Waiting" },
  blocked: { label: "Blocked" },
  todo: { label: "To do" },
  dropped: { label: "Dropped" },
};
/** The statuses a count line shows: dropped steps are named only when there are some. */
const counted = (order: RoadmapItemStatus[], c: StatusCounts): RoadmapItemStatus[] => (c.dropped ? [...order, "dropped"] : order);
const isOpenStep = (st: RoadmapItemStatus) => st !== "done" && st !== "dropped";

type FilterMode = "open" | "you" | "all" | "done";

function ageText(iso?: string): string {
  if (!iso) return "unknown";
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return iso;
  const h = (Date.now() - ts) / 3_600_000;
  if (h < 1) return "just now";
  if (h < 48) return `${Math.round(h)} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

function streamAnchor(id: string): string {
  return `stream-${id.replace(/[^a-zA-Z0-9_-]+/g, "-")}`;
}

function phaseAnchor(streamId: string, phaseId: string): string {
  return `phase-${streamId.replace(/[^a-zA-Z0-9_-]+/g, "-")}-${phaseId.replace(/[^a-zA-Z0-9_-]+/g, "-")}`;
}

function CustomSections({
  sections,
  renderedSections,
}: {
  sections: RoadmapCustomSection[];
  renderedSections: Record<string, string>;
}) {
  if (!sections.length) return null;
  return (
    <div className="rm-sections">
      {sections.map((sec) => (
        <details key={sec.id} className="rm-md-section" open={sec.open}>
          <summary>
            <span>{sec.title}</span>
            {sec.file ? <code className="rm-sub-inline">{sec.file}</code> : null}
          </summary>
          {sec.error ? (
            <p className="rm-drift">
              <Icon name="warning" size={13} /> {sec.error}
            </p>
          ) : (
            <div
              className="rm-md-body md-body"
              dangerouslySetInnerHTML={{ __html: renderedSections[sec.id] ?? "" }}
            />
          )}
        </details>
      ))}
    </div>
  );
}

const FILTER_TOOLTIP: Record<FilterMode, string> = {
  open: "Show steps that are neither done nor dropped",
  you: "Show open steps assigned to you (owner: me)",
  all: "Show all steps, done and dropped ones included",
  done: "Show only completed steps",
};

function matchesFilter(it: ResolvedRoadmapItem, filter: FilterMode, q: string): boolean {
  const st = it.effectiveStatus;
  if (filter === "open" && !isOpenStep(st)) return false;
  if (filter === "done" && st !== "done") return false;
  if (filter === "you" && (it.owner !== "me" || !isOpenStep(st))) return false;
  if (q) {
    const hay = `${it.title} ${it.note ?? ""} ${it.task ?? ""} ${it.step ?? ""}`.toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
}

function StreamCard({ s, waiting, onSelect }: { s: ResolvedRoadmapStream; waiting: WaitingTally; onSelect: (id: string) => void }) {
  return (
    <a
      className="rm-scard"
      href={`#${streamAnchor(s.id)}`}
      onClick={(e) => {
        e.preventDefault();
        onSelect(s.id);
      }}
    >
      <div className="rm-scard-top">
        <span className="rm-scard-title">{s.title}</span>
        <span className="rm-scard-pct">{s.counts.pct}%</span>
      </div>
      <CompletionBar done={s.counts.done} total={s.counts.total} pct={s.counts.pct} />
      <div className="rm-scounts">
        {counted(STATUS_ORDER, s.counts).map((st) => (
          <span key={st}>
            <i className={`rm-dot rm-g-${st}`} />
            {s.counts[st]} {STATUS_META[st].label.toLowerCase()}
          </span>
        ))}
      </div>
      <div className="rm-scard-foot">
        <span
          className={s.stale ? "rm-warn-text" : undefined}
          title={s.stale ? "Stream file has not been updated in over 48 hours" : `Last updated ${s.updated ?? "unknown"}`}
        >
          updated {ageText(s.updated)}
        </span>
        <span>
          {s.liveWorker ? (
            <span className="rm-live-pill">
              <Icon name="bot" size={12} /> {s.liveWorker.harness}
            </span>
          ) : (
            waitingText(waiting)
          )}
        </span>
      </div>
    </a>
  );
}

export function RoadmapDetailView({
  roadmap,
  taskMeta,
  renderedSections,
}: {
  roadmap: ResolvedRoadmap;
  taskMeta: RoadmapTaskMeta;
  renderedSections: Record<string, string>;
}) {
  const router = useRouter();
  const [filter, setFilter] = useState<FilterMode>("open");
  const [query, setQuery] = useState("");
  const live = useRoadmapLive();
  // A task chip opens the Tasks inspector as a sheet, kept in the address (?task=) so Back closes it.
  const taskParam = useDetailParam("task", { shallow: true });
  const activeTaskId = taskParam.value;
  const [phaseOpen, setPhaseOpen] = useState<Record<string, boolean>>({});
  const [streamOpen, setStreamOpen] = useState<Record<string, boolean>>({});
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [answeringId, setAnsweringId] = useState<string | null>(null);
  const [answerError, setAnswerError] = useState<string | null>(null);

  function flashScrollTo(domId: string) {
    setHighlightId(domId);
    setTimeout(() => {
      document.getElementById(domId)?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 60);
    setTimeout(() => {
      setHighlightId((cur) => (cur === domId ? null : cur));
    }, 2200);
  }

  function jumpToStream(streamId: string) {
    setStreamOpen((prev) => ({ ...prev, [streamId]: true }));
    flashScrollTo(streamAnchor(streamId));
  }

  // One request id per question and the state this page shows: a double click
  // is an exact retry, a second button a conflict. A refresh starts new ones.
  const requestIds = useMemo(() => new Map<string, string>(), [roadmap]);
  function requestIdFor(decisionId: string, expected: string): string {
    const key = `${decisionId}:${expected}`;
    if (!requestIds.has(key)) requestIds.set(key, newRequestId());
    return requestIds.get(key)!;
  }

  async function handleDecisionAnswer(decisionId: string, expected: string | undefined, choice: string) {
    setAnsweringId(decisionId);
    setAnswerError(null);
    try {
      const res = await fetch(`/api/decisions/${encodeURIComponent(decisionId)}/answer`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // The state this page showed (an unanswered or damaged question) and its
        // request id; a stale page gets 409 instead of overwriting.
        body: JSON.stringify(answerBody(choice, expected, expected ? requestIdFor(decisionId, expected) : undefined)),
      });
      const outcome = answerOutcome(res.status, (await res.json().catch(() => ({}))) as { error?: string; delivery?: { status?: string; error?: string } });
      if (outcome.refresh) router.refresh();
      if (outcome.message) setAnswerError(outcome.message);
    } catch (e) {
      setAnswerError(e instanceof Error ? e.message : String(e));
    } finally {
      setAnsweringId(null);
    }
  }

  useEffect(() => {
    const hasUncachedPr = roadmap.streams.some((s) =>
      s.phases.some((p) =>
        p.items.some((it) =>
          (it.links ?? []).some(
            (u) => /^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+/i.test(u) && !it.linkStates?.[u],
          ),
        ),
      ),
    );
    if (!hasUncachedPr) return;
    let cancelled = false;
    fetch("/api/roadmaps/pr-status", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ slug: roadmap.slug }),
    })
      .then((r) => (r.ok ? (r.json() as Promise<{ updated?: number }>) : null))
      .then((d) => {
        if (!cancelled && d && (d.updated ?? 0) > 0) router.refresh();
      })
      .catch(() => {
        /* ignore background PR lookup errors */
      });
    return () => {
      cancelled = true;
    };
  }, [roadmap.slug, roadmap.streams, router]);

  const q = query.trim().toLowerCase();
  // A search or a filter decides which streams show; an earlier fold or open no longer applies.
  useEffect(() => setStreamOpen((prev) => (Object.keys(prev).length ? {} : prev)), [q, filter]);

  const filteredWaiting = useMemo(() => {
    if (!q) return roadmap.waitingOnOwner;
    return roadmap.waitingOnOwner.filter((w) =>
      `${w.title} ${w.why ?? ""} ${w.task ?? ""} ${w.streamTitle ?? ""}`.toLowerCase().includes(q),
    );
  }, [roadmap.waitingOnOwner, q]);

  // A finished or archived roadmap is history: its steps are not asked for proof any more.
  const asksForProof = roadmap.status !== "complete" && roadmap.status !== "archived";

  return (
    <div className="rm-page">
      <PageHeading
        title={roadmap.title}
        sub={
          <>
            <span className="rm-key">{roadmap.slug}</span> · {roadmap.kind}
          </>
        }
        back={{ href: "/roadmaps", label: "Roadmaps" }}
      />

      <section className="rm-summary-card" aria-label="Roadmap progress">
        <div className="rm-summary-top">
          <span className="rm-summary-pct">
            {roadmap.counts.done}/{roadmap.counts.total} done · {roadmap.counts.pct}%
          </span>
          <RoadmapStatusBadge status={roadmap.status} />
          {roadmap.driftCount > 0 ? (
            <span className="rm-badge" data-tone="danger" title="Steps whose status disagrees with their linked Dodd task status">
              <Icon name="error" size={13} /> {roadmap.driftCount} drift
            </span>
          ) : null}
          {roadmap.readyCount > 0 ? (
            <span className="rm-badge" data-tone="ok" title="Steps that were waiting on a task or step and can start now">
              <Icon name="success" size={13} /> {roadmap.readyCount} ready
            </span>
          ) : null}
          {asksForProof && roadmap.unprovenCount > 0 ? (
            <span className="rm-badge" title={'Done steps whose note does not say what was checked ("Proof: ...")'}>
              {roadmap.unprovenCount} without proof
            </span>
          ) : null}
          <RoadmapLive state={live} />
        </div>
        {roadmap.counts.total > 0 ? (
          <CompletionBar done={roadmap.counts.done} total={roadmap.counts.total} pct={roadmap.counts.pct} />
        ) : null}
        <div className="rm-scounts">
          {counted(SUMMARY_ORDER, roadmap.counts).map((st) => (
            <span key={st}>
              <i className={`rm-dot rm-g-${st}`} />
              {roadmap.counts[st]} {STATUS_META[st].label.toLowerCase()}
            </span>
          ))}
        </div>
        {roadmap.summary ? <p className="rm-summary">{roadmap.summary}</p> : null}
      </section>

      {roadmap.error ? (
        <p className="a-banner" data-severity="critical" role="alert">
          <Icon name="error" />
          <span>{roadmap.error}</span>
        </p>
      ) : null}

      <div className="mbar">
        <label className="a-field">
          <Icon name="search" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search steps, notes, tasks…"
            aria-label="Search roadmap"
          />
        </label>
        <div className="a-seg" role="group" aria-label="Filter steps">
          {(
            [
              ["open", "Open"],
              ["you", "Yours"],
              ["all", "All"],
              ["done", "Done"],
            ] as const
          ).map(([id, label]) => (
            <button key={id} type="button" title={FILTER_TOOLTIP[id]} aria-pressed={filter === id} onClick={() => setFilter(id)}>
              {label}
            </button>
          ))}
        </div>
      </div>

      {roadmap.streams.length > 0 ? (
        <div className="rm-scards">
          {roadmap.streams.map((s) => (
            <StreamCard key={s.id} s={s} waiting={tallyWaiting(roadmap.waitingOnOwner, s.id)} onSelect={jumpToStream} />
          ))}
        </div>
      ) : (
        <EmptyBlock title="No streams or phases yet">
          Add <code>roadmap.yaml</code> or <code>streams/*.yaml</code> inside <code>content/roadmaps/{roadmap.slug}/</code>.
        </EmptyBlock>
      )}

      <CustomSections sections={roadmap.sections} renderedSections={renderedSections} />

      <details className="rm-panel rm-panel-details" open>
        <summary className="rm-panel-summary">
          <h2>
            Waiting on you <span className="rm-sub-inline">({filteredWaiting.length})</span>
          </h2>
        </summary>
        {answerError ? (
          <p className="rm-drift" role="alert">
            <Icon name="error" size={13} /> {answerError}
          </p>
        ) : null}
        {filteredWaiting.length ? (
          <div className="rm-you-groups">
            {(() => {
              const groups = new Map<string, typeof filteredWaiting>();
              for (const w of filteredWaiting) {
                const label = w.kind === "decision" ? "Decisions" : w.streamTitle ?? "Owner";
                const list = groups.get(label) ?? [];
                list.push(w);
                groups.set(label, list);
              }
              return [...groups.entries()].map(([groupLabel, items]) => (
                <div key={groupLabel} className="rm-you-group">
                  <div className="rm-you-group-head">
                    <span>{groupLabel}</span>
                    <span className="rm-sub-inline">{items.length}</span>
                  </div>
                  <ul className="rm-you-list">
                    {items.map((w, idx) => (
                      <li key={`${w.task ?? w.title}-${idx}`} className="rm-you-item">
                        <div className="rm-you-body">
                          <div className="rm-you-title">{w.title}</div>
                          {w.why ? <div className="rm-note">{w.why}</div> : null}
                          {w.kind === "decision" && w.decisionId && w.options?.length ? (
                            <div className="rm-answers" role="group" aria-label={`Answers to ${w.title}`}>
                              {w.options.map((opt, i) => (
                                <button
                                  key={opt}
                                  type="button"
                                  className="rm-answer"
                                  disabled={answeringId === w.decisionId}
                                  onClick={() => handleDecisionAnswer(w.decisionId!, w.decisionExpected, opt)}
                                >
                                  <span className="rm-answer-letter" aria-hidden="true">{String.fromCharCode(65 + (i % 26))}</span>
                                  <span>{opt}</span>
                                </button>
                              ))}
                            </div>
                          ) : null}
                        </div>
                        <div className="rm-item-task">
                          {w.task ? (
                            <TaskChip
                              id={w.task}
                              taskKey={w.taskKey}
                              title={w.taskTitle}
                              status={w.taskStatus}
                              onSelect={taskParam.open}
                            />
                          ) : null}
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              ));
            })()}
          </div>
        ) : (
          <p className="rm-empty">Nothing waiting right now.</p>
        )}
      </details>

      {/* Timeline, matrix and dependency views are deferred (Q94): phases and Waiting on you stay. */}
      {roadmap.streams.map((s) => {
        if (s.error) {
          return (
            <section key={s.id} id={streamAnchor(s.id)} className="rm-stream">
              <h2>{s.title}</h2>
              <p className="a-banner" data-severity="critical" role="alert">
                <Icon name="error" />
                <span>Could not read stream: {s.error}</span>
              </p>
            </section>
          );
        }

        const visiblePhases = s.phases
          .map((p) => ({
            phase: p,
            items: p.items.filter((it) => matchesFilter(it, filter, q)),
          }))
          .filter((p) => p.items.length > 0);

        const sid = streamAnchor(s.id);
        // A stream with work left is open (frames 0104 and 0134 fold the rest); a search or a filter other than Open opens all.
        const streamIsOpen = s.id in streamOpen ? streamOpen[s.id] : !!q || filter !== "open" || s.counts.done < s.counts.total;
        return (
          <details
            key={s.id}
            id={sid}
            className={`rm-stream ${highlightId === sid ? "rm-highlight" : ""}`}
            open={streamIsOpen}
            onToggle={(e) => {
              const next = (e.currentTarget as HTMLDetailsElement).open;
              setStreamOpen((prev) => (prev[s.id] === next ? prev : { ...prev, [s.id]: next }));
            }}
          >
            <summary className="rm-shead rm-shead--sum">
              <h2 className="rm-shead-title">{s.title}</h2>
              <span className="rm-sub-inline rm-shead-sub">
                {s.counts.done} of {s.counts.total} done · updated {ageText(s.updated)}
              </span>
              <span className="rm-scard-pct">{s.counts.pct}%</span>
            </summary>

            {s.summary ? <p className="rm-summary">{s.summary}</p> : null}

            <CustomSections sections={s.sections} renderedSections={renderedSections} />

            {s.next.length ? (
              <div className="rm-next">
                <h3>Next</h3>
                <ol>
                  {s.next.map((n, i) => (
                    <li key={i}>{n}</li>
                  ))}
                </ol>
              </div>
            ) : null}

            {visiblePhases.length ? (
              visiblePhases.map(({ phase, items }) => {
                const phaseKey = `${s.id}:${phase.id}`;
                const pid = phaseAnchor(s.id, phase.id);
                const defaultOpen = !!q || filter !== "open" || !phase.complete;
                const isOpen = phaseKey in phaseOpen ? phaseOpen[phaseKey] : defaultOpen;
                return (
                  <details
                    key={phase.id}
                    id={pid}
                    className={`rm-phase ${highlightId === pid ? "rm-highlight" : ""}`}
                    open={isOpen}
                    onToggle={(e) => {
                      const next = (e.currentTarget as HTMLDetailsElement).open;
                      setPhaseOpen((prev) => (prev[phaseKey] === next ? prev : { ...prev, [phaseKey]: next }));
                    }}
                  >
                    <summary>
                      <span className="rm-ph-id">{phase.id}</span>
                      <span className="rm-ph-title">{phase.title}</span>
                      <span className="rm-ph-count">
                        {phase.counts.done}/{phase.counts.total}
                      </span>
                      <span className="rm-mini">
                        <span style={{ width: `${phase.counts.pct}%` }} />
                      </span>
                    </summary>
                    <ul className="rm-items">
                      {items.map((it, idx) => {
                        const meta = STATUS_META[it.effectiveStatus];
                        return (
                          <li key={`${it.id ?? it.title}-${idx}`} className="rm-item" data-status={it.effectiveStatus}>
                            <StatusTag tone={it.ready ? "todo" : it.effectiveStatus === "dropped" ? "off" : it.effectiveStatus} className="rm-pill">
                              {it.ready ? "Ready" : meta.label}
                            </StatusTag>
                            <div className="rm-item-body">
                              <div className="rm-item-title">
                                {it.title}
                                {it.owner === "me" ? <span className="rm-you">you</span> : null}
                                {it.liveWorker ? (
                                  <span className="rm-live-pill" title={it.liveWorker.doing ?? it.liveWorker.branch}>
                                    <Icon name="bot" size={12} /> {it.liveWorker.harness}
                                  </span>
                                ) : null}
                              </div>
                              {it.note ? <div className="rm-note">{it.note}</div> : null}
                              {asksForProof && it.unproven ? <div className="rm-note">No proof: the note does not say what was checked.</div> : null}
                              {it.blockers?.length ? (
                                <div className="rm-note" data-testid="rm-blockers">
                                  {it.ready ? "Unblocked: " : "Waiting on: "}
                                  {it.blockers.map((b, i) => (
                                    <span key={`${b.ref}-${i}`}>
                                      {i > 0 ? ", " : ""}
                                      <code>{b.ref}</code> ({b.reason ?? (b.kind === "unknown" ? "not found" : b.resolved ? "closed" : b.status ?? "open")})
                                    </span>
                                  ))}
                                </div>
                              ) : null}
                              {it.drift ? (
                                <div className="rm-drift">
                                  <Icon name="warning" size={13} /> {it.drift}
                                </div>
                              ) : null}
                              {it.links?.length ? (
                                <div className="rm-links">
                                  {it.links.map((u, linkIdx) => {
                                    const pr = it.linkStates?.[u];
                                    return (
                                      <span key={`${u}-${linkIdx}`} className="rm-link-item">
                                        <a href={safeHref(u)} target="_blank" rel="noopener noreferrer" className="a-link">
                                          {shortLink(u)} ↗
                                        </a>
                                        {pr ? (
                                          <span
                                            className={`rm-pr-badge rm-pr-${pr.state}`}
                                            title={`Cached PR status: ${pr.draft ? "draft " : ""}${pr.state}${pr.ci ? ` · CI ${pr.ci}` : ""}`}
                                          >
                                            {pr.draft ? "draft" : pr.state}
                                            {pr.ci ? ` · ${pr.ci}` : ""}
                                          </span>
                                        ) : null}
                                      </span>
                                    );
                                  })}
                                </div>
                              ) : null}
                            </div>
                            <div className="rm-item-task">
                              {it.task ? (
                                <TaskChip
                                  id={it.task}
                                  taskKey={it.linkedTask?.key}
                                  title={it.linkedTask?.title}
                                  status={it.linkedTask?.status}
                                  onSelect={taskParam.open}
                                />
                              ) : null}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </details>
                );
              })
            ) : (
              <p className="rm-empty">No steps match the current filter.</p>
            )}

            {s.mission ? (
              <div className="rm-sfoot">
                {s.mission && missionSlugOf(s.mission) ? (
                  <Link href={`/missions?mission=${encodeURIComponent(missionSlugOf(s.mission)!)}`} className="rm-btn" aria-label={`Inspect the mission of ${s.title}`}>
                    <Icon name="flag" size={14} /> Mission
                  </Link>
                ) : null}
                {s.mission ? (
                  <Link
                    href={`/library?item=${encodeURIComponent(s.mission.replace(/^content[\\/]/, "").replace(/\\/g, "/"))}`}
                    className="rm-btn"
                    aria-label={`Open the mission document of ${s.title}`}
                  >
                    <Icon name="book" size={14} /> Document
                  </Link>
                ) : null}
              </div>
            ) : null}
          </details>
        );
      })}

      {activeTaskId ? (
        <TaskDetail
          key={activeTaskId}
          id={activeTaskId}
          initial={null}
          projects={taskMeta.projects}
          chips={taskMeta.chips?.[activeTaskId]}
          labels={taskMeta.labels}
          statuses={taskMeta.statuses}
          priorities={taskMeta.priorities}
          onClose={taskParam.close}
          onChanged={() => router.refresh()}
          open
          overlay
        />
      ) : null}
    </div>
  );
}
