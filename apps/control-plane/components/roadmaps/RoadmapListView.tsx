"use client";

// The Roadmaps list (frames 0185 and 0134): a register of roadmaps with status, progress, streams,
// what waits on you, drift and the last update, then "Waiting on you" across every roadmap as a
// list (Q94). A table beside the rail, cards on a phone (760px and under). The timeline, matrix and
// dependency views are not in v0.53 (Q94), so nothing here points at them.
// Styles: app/styles/roadmaps.css. Pinned by scripts/roadmap-list.selftest.ts.

import Link from "next/link";
import { useMemo, useState } from "react";
import type { RoadmapSummary, RoadmapItemStatus } from "@dodd/roadmaps/types";
import { sumWaiting, waitingParts, waitingText } from "@dodd/roadmaps/waiting";
import { Icon } from "@/components/ui/Icon";
import { PageHeading } from "@/components/ui/PageFrame";
import { EmptyBlock } from "@/components/ui/StateBlocks";
import { ago } from "@/lib/format/display";
import type { RoadmapWaitingRow } from "@/lib/roadmap-waiting";
import { RoadmapLive, useRoadmapLive } from "./RoadmapLive";
import { RoadmapStatusBadge } from "./RoadmapStatusBadge";

const STATUS_KEYS: RoadmapItemStatus[] = ["done", "doing", "waiting", "blocked", "todo"];
const STATUS_LABEL: Record<RoadmapItemStatus, string> = {
  done: "done",
  doing: "in progress",
  waiting: "waiting",
  blocked: "blocked",
  todo: "to do",
};

const TABS = [
  { id: "active", label: "Active", title: "Roadmaps with work in progress" },
  { id: "draft", label: "Draft", title: "Roadmaps not yet started (all steps to do)" },
  { id: "complete", label: "Complete", title: "Roadmaps where all steps are done" },
  { id: "all", label: "All", title: "Show all roadmaps regardless of status" },
] as const;

const roadmapHref = (slug: string) => `/roadmaps/${encodeURIComponent(slug)}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const streamAnchor = (id: string) => `stream-${id.replace(/[^a-zA-Z0-9_-]+/g, "-")}`;
const stepHref = (w: RoadmapWaitingRow) => `${roadmapHref(w.slug)}${w.streamId ? `#${streamAnchor(w.streamId)}` : ""}`;

function Progress({ r }: { r: RoadmapSummary }) {
  return (
    <div className="rl-progress">
      <span className="rl-progress-text">
        {r.counts.done} of {r.counts.total} · {r.counts.pct}%
      </span>
      <div className="rm-stack" role="img" aria-label={`${r.counts.done} of ${r.counts.total} done`}>
        {STATUS_KEYS.map((st) => (r.counts[st] ? <span key={st} className={`rm-seg rm-g-${st}`} style={{ flex: r.counts[st] }} title={`${STATUS_LABEL[st]}: ${r.counts[st]}`} /> : null))}
      </div>
    </div>
  );
}

const Waiting = ({ r }: { r: RoadmapSummary }) =>
  r.waitingCount > 0 ? (
    <span className="rm-badge" data-tone="warn" title="Explicit owner actions plus open decision_ask questions on roadmap tasks">
      <Icon name="warning" size={13} /> {waitingParts(r.waiting)}
    </span>
  ) : (
    <span className="rl-none">none</span>
  );

const Drift = ({ r }: { r: RoadmapSummary }) =>
  r.driftCount > 0 ? (
    <span className="rm-badge" data-tone="danger" title="Steps whose status disagrees with their linked Dodd task">
      {r.driftCount} drifted
    </span>
  ) : (
    <span className="rl-none">none</span>
  );

export function RoadmapListView({ roadmaps, waiting, now }: { roadmaps: RoadmapSummary[]; waiting: RoadmapWaitingRow[]; now: number }) {
  const [filter, setFilter] = useState<(typeof TABS)[number]["id"]>("active");
  const [query, setQuery] = useState("");
  const live = useRoadmapLive();

  const counts = useMemo(
    () => ({
      active: roadmaps.filter((r) => r.status === "active").length,
      draft: roadmaps.filter((r) => r.status === "draft").length,
      complete: roadmaps.filter((r) => r.status === "complete").length,
      all: roadmaps.length,
    }),
    [roadmaps],
  );

  const q = query.trim().toLowerCase();
  const visible = useMemo(
    () =>
      roadmaps.filter((r) => {
        if (!q) return filter === "all" || r.status === filter;
        const streamNames = r.streams.map((s) => s.title).join(" ");
        return `${r.title} ${r.slug} ${r.summary ?? ""} ${r.kind} ${streamNames}`.toLowerCase().includes(q);
      }),
    [roadmaps, filter, q],
  );

  const active = counts.active;
  const waitingAll = sumWaiting(roadmaps.map((r) => r.waiting));
  const updated = (r: RoadmapSummary) => ago(r.mtime, now) || "—";

  return (
    <div className="rm-page">
      <PageHeading
        title="Roadmaps"
        sub={`${plural(roadmaps.length, "roadmap")} · ${active} active · ${waitingText(waitingAll)}`}
      />

      <div className="mbar">
        <label className="a-field">
          <Icon name="search" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Filter ${plural(roadmaps.length, "roadmap")}…`} aria-label="Filter roadmaps" />
        </label>
        <div className="a-seg" role="group" aria-label="Status">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              title={t.title}
              aria-pressed={!q && filter === t.id}
              onClick={() => {
                setQuery("");
                setFilter(t.id);
              }}
            >
              {t.label} {counts[t.id]}
            </button>
          ))}
        </div>
        <RoadmapLive state={live} />
      </div>

      {visible.length ? (
        <>
          <div className="rl-wrap" role="region" aria-label="Roadmaps register" tabIndex={0}>
            <table className="rl-table">
              <thead>
                <tr>
                  <th scope="col">Roadmap</th>
                  <th scope="col">Status</th>
                  <th scope="col">Progress</th>
                  <th scope="col">Streams</th>
                  <th scope="col">Waiting on you</th>
                  <th scope="col">Drift</th>
                  <th scope="col">Updated</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((r) => (
                  <tr key={r.slug}>
                    <td>
                      <Link className="rl-title" href={roadmapHref(r.slug)} title={r.summary || undefined}>{r.title}</Link>
                      <small className="rl-key">{r.slug} · {r.kind}</small>
                    </td>
                    <td><RoadmapStatusBadge status={r.status} /></td>
                    <td><Progress r={r} /></td>
                    <td className="rl-nowrap">{plural(r.streamCount, "stream")}</td>
                    <td><Waiting r={r} /></td>
                    <td><Drift r={r} /></td>
                    <td className="rl-nowrap" suppressHydrationWarning>{updated(r)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="rl-cards" aria-label="Roadmaps register">
            {visible.map((r) => (
              <li key={r.slug}>
                <p className="rl-card-top">
                  <span>{r.slug} · {r.kind}</span>
                  <RoadmapStatusBadge status={r.status} />
                </p>
                <Link className="rl-card-title" href={roadmapHref(r.slug)}>{r.title}</Link>
                <Progress r={r} />
                <p className="rl-card-meta">
                  <span>{plural(r.streamCount, "stream")}</span>
                  {r.waitingCount > 0 ? <Waiting r={r} /> : null}
                  {r.driftCount > 0 ? <Drift r={r} /> : null}
                  <span suppressHydrationWarning>Updated {updated(r)}</span>
                </p>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <EmptyBlock title={roadmaps.length ? "No roadmaps match that filter" : "No roadmaps yet"}>
          {roadmaps.length ? null : "Create one under content/roadmaps/<slug>/ or use Capture (n)."}
        </EmptyBlock>
      )}

      <section className="rl-waiting" aria-labelledby="rl-waiting-h">
        <h2 id="rl-waiting-h">
          Waiting on you <small>{waiting.length}</small>
        </h2>
        {waiting.length ? (
          <ul className="rl-wait-list">
            {waiting.map((w, i) => (
              <li key={`${w.slug}:${w.taskKey ?? w.title}:${i}`}>
                <span className="rl-wait-key">{w.taskKey ?? (w.kind === "decision" ? "Decision" : "Step")}</span>
                <span className="rl-wait-body">
                  <b>{w.title}</b>
                  <small>{w.roadmapTitle}{w.streamTitle ? ` · ${w.streamTitle}` : ""}</small>
                </span>
                <Link className="rl-open" href={stepHref(w)} aria-label={`Open step: ${w.title}`}>Open step</Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="rm-empty">Nothing waits on you right now.</p>
        )}
      </section>
    </div>
  );
}
