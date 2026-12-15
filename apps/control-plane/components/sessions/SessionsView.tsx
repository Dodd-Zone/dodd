"use client";

// Sessions: an agent's own transcripts, one agent per tab (/sessions is
// Claude Code's, /sessions/codex Codex's; lib/session-agents.ts). A tab shows
// only for an agent with at least one session on this machine. Each reads
// through /api/sessions?agent= with its own reader (scripts/<agent>-sessions.cjs);
// the tracking below (tasks, mission logs, untracked) is Claude Code's only.
//
// What changed from the first port (issue #7):
//   - The list gets the whole width until a session is selected; the empty
//     detail pane used to take four fifths of the screen.
//   - Scheduled Dodd runs are named by their job ("Scheduled run: inbound-fetch")
//     instead of six identical "Read the file ... prompt.md" rows, can be
//     shown on their own, and are then grouped by job. When run-state knows
//     the run (joined on claude's session id) the row carries its exact cost.
//   - Enter in the search box searches the user's own messages across every
//     transcript (the reader's deep --filter mode: your messages, Claude's replies, tool
//     inputs and tool output, each term somewhere in the session);
//     typing alone still filters the list.
//
//   - Untracked (?view=untracked): interactive sessions from the last week
//     that no task or mission log records. The panel above a session's detail
//     links it to a task, makes a task from it, or dismisses it.
//
// Codex: All, Yours (sessions you started) and From Claude Code (tasks the
// codex plugin handed over); Codex's subagent threads are left out, as Claude
// Code's are.
//
// Deep-link: ?id=<sessionId> pre-selects a session.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { getSessions, getSessionDetail } from "@/lib/api-client";
import { createLatest } from "@/lib/latest-request";
import type { SessionListRow, SessionDetail } from "@/lib/types";
import { projectBase, rowLabel } from "@/lib/page-format";
import { formatCost } from "@/lib/pulse-format";
import { SessionDetailPane } from "@/components/sessions/SessionDetailPane";
import { SessionTracking, type TrackingState } from "@/components/sessions/SessionTracking";
import { Select } from "@/components/primitives/Select";
import { PageHeading } from "@/components/ui/PageFrame";
import { Segmented } from "@/components/ui/Segmented";
import { CompactFilters } from "@/components/ui/CompactFilters";
import { RegisterSplit, useSplitMode, type RowProps } from "@/components/register/RegisterSplit";
import { RegisterInspector } from "@/components/register/RegisterInspector";
import { EmptyBlock, ErrorBlock, LoadingBlock } from "@/components/ui/StateBlocks";
import { RecordTitle } from "@/components/shell/RecordTitle";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import { dateInZone, groupByDay, shortDay, stampInZone } from "@/lib/zone-time";
import { agentPath, sessionAgent, type SessionAgent, type SessionAgentId, type SessionAgentTab } from "@/lib/session-agents";

const SEARCH_DEBOUNCE_MS = 220;
const LIST_LIMIT = 200;

type Kind = "all" | "interactive" | "scheduled" | "untracked" | "yours" | "handed";

/** Matches UNTRACKED_DAYS in lib/data/sessions.ts. */
const UNTRACKED_DAYS = 7;

const KINDS: { id: Kind; label: string; title: string }[] = [
  { id: "all", label: "All", title: "Every session in the list" },
  { id: "interactive", label: "Interactive", title: "Sessions you ran" },
  { id: "scheduled", label: "Scheduled", title: "Scheduled Dodd runs, grouped by job" },
  { id: "untracked", label: "Untracked", title: `Interactive sessions from the last ${UNTRACKED_DAYS} days that no task or mission log records` },
];

/** Codex sessions Claude Code started (the codex plugin hands it a task). */
const HANDED_BY = "Claude Code";

const CODEX_KINDS: { id: Kind; label: string; title: string }[] = [
  { id: "all", label: "All", title: "Every session in the list" },
  { id: "yours", label: "Yours", title: "Sessions you started: the Codex CLI, app or IDE extension" },
  { id: "handed", label: "From Claude Code", title: "Tasks Claude Code handed to Codex (the codex plugin)" },
];

function isUntracked(s: SessionListRow): boolean {
  // Only Claude Code sessions carry tracking (the reader of another agent sets no `tracked`).
  if (s.tracked === undefined || s.tracked || s.job) return false;
  const t = s.mtime ? Date.parse(s.mtime) : 0;
  return !!t && Date.now() - t < UNTRACKED_DAYS * 86_400_000;
}

/** Render the reader's **term** markers as <mark>, everything else as text. */
function Snippet({ text }: { text: string }) {
  const parts = text.split(/\*\*(.+?)\*\*/g);
  return (
    <>
      {parts.map((p, i) => (i % 2 ? <mark key={i}>{p}</mark> : <span key={i}>{p}</span>))}
    </>
  );
}

const MATCH_IN: Record<string, string> = { you: "your messages", claude: "Claude's replies", codex: "Codex's replies", antigravity: "Antigravity's replies", "tool input": "tool inputs", "tool output": "tool output" };

/** A row's state, shown as its dot: what needs a look comes first. */
function rowState(s: SessionListRow): "failed" | "untracked" | "scheduled" | "tracked" | "plain" {
  if (s.run?.status === "failed" || s.run?.degraded) return "failed";
  if (isUntracked(s)) return "untracked";
  if (s.job) return "scheduled";
  if (s.tracked) return "tracked";
  return "plain";
}


/** "08:14" today, else "6 Dec, 19:40": on the workspace's clock, like the day groups. */
function startedLabel(iso: string | undefined, timeZone: string | undefined): string {
  const stamp = iso ? stampInZone(iso, timeZone) : "";
  if (!stamp) return "";
  const today = dateInZone(new Date(), timeZone);
  return stamp.slice(0, 10) === today ? stamp.slice(11) : `${shortDay(stamp.slice(0, 10), today)}, ${stamp.slice(11)}`;
}

/** "42m", "1h 05m", "14s": from the first to the last message. */
function lengthLabel(s: SessionListRow): string {
  const a = s.startTime ? Date.parse(s.startTime) : NaN;
  const b = s.endTime ? Date.parse(s.endTime) : s.mtime ? Date.parse(s.mtime) : NaN;
  if (Number.isNaN(a) || Number.isNaN(b) || b < a) return "";
  const sec = Math.round((b - a) / 1000);
  if (sec < 60) return `${sec}s`;
  const min = Math.round(sec / 60);
  return min < 60 ? `${min}m` : `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, "0")}m`;
}

/** The agent's short mark before a session id ("cc · 7c2e91ab"). */
const MARK: Record<string, string> = { claude: "cc", codex: "cx", antigravity: "ag" };

/** What accounts for the session, as one tag: a task, a session log, a scheduled run, a dismissal, or Untracked. */
function TrackingTag({ s, state }: { s: SessionListRow; state: ReturnType<typeof rowState> }) {
  const run = s.run;
  if (run?.status === "failed") return <span className="ss-tag" data-tone="danger">Run failed</span>;
  if (run?.degraded) return <span className="ss-tag" data-tone="warn">{run.deniedTools?.length ?? 0} blocked</span>;
  if (state === "untracked") return <span className="ss-tag" data-tone="warn">Untracked</span>;
  const task = (s.tasks ?? [])[0];
  if (task) return <span className="ss-tag" data-tone="accent" title={task.title}>{task.id}{(s.tasks ?? []).length > 1 ? ` +${(s.tasks ?? []).length - 1}` : ""}</span>;
  if ((s.missions ?? []).length) return <span className="ss-tag" data-tone="ok">Session log</span>;
  if (s.job) return <span className="ss-tag">Scheduled run</span>;
  if (s.dismissed) return <span className="ss-tag">Dismissed</span>;
  return null;
}

function SessionRowItem({
  s,
  active,
  rowProps,
  agent,
}: {
  s: SessionListRow;
  active: boolean;
  rowProps: RowProps;
  agent: SessionAgent;
}) {
  const state = rowState(s);
  const zone = useWorkspaceZone();
  return (
    <button type="button" className="ss-row" data-active={active || undefined} data-state={state} {...rowProps}>
      <span className="ss-c-title">
        <span className="ss-item-title">{s.job ? `${s.job}${s.startTime ? ` · ${startedLabel(s.startTime, zone)}` : ""}` : rowLabel(s)}</span>
        {s.matchSnippet ? (
          <span className="ss-item-snippet">
            <Snippet text={s.matchSnippet} />
          </span>
        ) : null}
        <span className="ss-id" title={s.root ? `read from ${s.root}` : undefined}>
          {MARK[agent.id] ?? agent.id} · {s.sessionId.slice(0, 8)}
          {s.root ? ` · ${projectBase(s.root)}` : ""}
          {s.originator === HANDED_BY ? " · from Claude Code" : ""}
          {typeof s.matchCount === "number" ? ` · ${s.matchCount} hit${s.matchCount === 1 ? "" : "s"}${s.matchIn ? ` in ${MATCH_IN[s.matchIn] ?? s.matchIn}` : ""}` : ""}
        </span>
      </span>
      <span className="ss-c-proj" title={s.cwd}>{projectBase(s.cwd)}</span>
      <span className="ss-c-kind">{s.job ? "Scheduled" : "Interactive"}</span>
      <span className="ss-c-model">{s.model ?? ""}</span>
      <span className="ss-c-start" suppressHydrationWarning>{startedLabel(s.startTime ?? s.mtime, zone)}</span>
      <span className="ss-c-len">{lengthLabel(s)}</span>
      <span className="ss-c-cost">{s.run?.costUsd != null ? formatCost(s.run.costUsd) : ""}</span>
      <span className="ss-c-track">{agent.id === "claude" ? <TrackingTag s={s} state={state} /> : null}</span>
    </button>
  );
}

/** Tells the page which session the inspector shows (an explicit ?id= or the desktop's first-row default). */
function InspectedId({ id, onId }: { id: string; onId: (id: string | null) => void }) {
  useEffect(() => {
    onId(id);
    return () => onId(null);
  }, [id, onId]);
  return null;
}

/** The agent switch (Claude Code, Codex, ...): one segment per agent with sessions; the page's own agent stays even with none. */
function AgentTabs({ current, tabs, count }: { current: SessionAgentId; tabs: SessionAgentTab[]; count?: number }) {
  const router = useRouter();
  const shown = tabs.some((t) => t.id === current) ? tabs : [...tabs, { id: current, label: sessionAgent(current)!.label, count: 0 }];
  if (count != null) {
    return (
      <Select
        className="ss-scope ss-agent-pick"
        aria-label="Agent"
        value={current}
        disabled={shown.length === 1}
        options={shown.map((t) => ({ value: t.id, label: t.label, hint: t.id === current ? count : t.count }))}
        onChange={(id) => router.push(agentPath(id))}
      />
    );
  }
  if (shown.length < 2) return null;
  return (
    <Segmented className="ss-agents" label="Agents" value={current} options={shown.map((t) => ({ id: t.id, label: t.label, count: t.count, href: agentPath(t.id) }))} />
  );
}

export function SessionsView({ agent: agentId = "claude", tabs = [] }: { agent?: SessionAgentId; tabs?: SessionAgentTab[] }) {
  const agent = sessionAgent(agentId)!;
  const phone = useSplitMode() === "page";
  const isClaude = agent.id === "claude";
  const kinds = isClaude ? KINDS : agent.id === "codex" ? CODEX_KINDS : [{ id: "all" as Kind, label: "All", title: "Every session in the list" }];
  const searchParams = useSearchParams();
  const urlId = searchParams.get("id");

  const [sessions, setSessions] = useState<SessionListRow[] | null>(null);
  const zone = useWorkspaceZone();
  const [listError, setListError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [project, setProject] = useState("all");
  const [kind, setKind] = useState<Kind>(isClaude && searchParams.get("view") === "untracked" ? "untracked" : "all");

  // Deep (transcript) search: its own result list, replacing the filtered one.
  const [deep, setDeep] = useState<{ query: string; rows: SessionListRow[] | null; error: string | null } | null>(null);

  // ?id= is the open session; the register split (components/register, R4) writes it, so Back closes it.
  // On a desktop the first session is shown when the address names none (not written to the address), so
  // the detail follows the session the inspector shows, which it reports (InspectedId), not the address.
  const [selectedId, setSelectedId] = useState<string | null>(urlId);
  const [detail, setDetail] = useState<SessionDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Only the newest transcript search may show its answer (a slow earlier one is dropped).
  const deepLatest = useRef(createLatest());
  useEffect(() => {
    const latest = deepLatest.current;
    return () => latest.cancel();
  }, [agent.id]);
  const clearDeep = useCallback(() => {
    deepLatest.current.cancel();
    setDeep(null);
  }, []);

  const loadList = useCallback(async () => {
    try {
      const data = await getSessions({ agent: agent.id, limit: LIST_LIMIT });
      setSessions(Array.isArray(data) ? data : []);
      setListError(null);
    } catch (e) {
      setListError((e as Error).message);
    }
  }, [agent.id]);

  useEffect(() => {
    loadList();
  }, [loadList]);

  const onSearchChange = useCallback((value: string) => {
    setSearch(value);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => setDebouncedSearch(value), SEARCH_DEBOUNCE_MS);
  }, []);

  const runDeepSearch = useCallback(async (query: string) => {
    const q = query.trim();
    if (q.length < 2) return;
    const isCurrent = deepLatest.current.begin();
    setDeep({ query: q, rows: null, error: null });
    try {
      const rows = await getSessions({ agent: agent.id, filter: q, limit: 50 });
      if (isCurrent()) setDeep({ query: q, rows: Array.isArray(rows) ? rows : [], error: null });
    } catch (e) {
      if (isCurrent()) setDeep({ query: q, rows: [], error: (e as Error).message });
    }
  }, [agent.id]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    setDetailError(null);
    getSessionDetail(selectedId, agent.id)
      .then((d) => {
        if (!cancelled) setDetail(d);
      })
      .catch((e) => {
        if (!cancelled) setDetailError((e as Error).message);
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId, agent.id]);

  const projects = useMemo(() => {
    const list = sessions || [];
    return ["all", ...[...new Set(list.map((s) => projectBase(s.cwd)))].sort()];
  }, [sessions]);

  const scheduledCount = useMemo(() => (sessions || []).filter((s) => s.job).length, [sessions]);
  const interactiveCount = (sessions?.length ?? 0) - scheduledCount;
  const untrackedCount = useMemo(() => (sessions || []).filter(isUntracked).length, [sessions]);
  const handedCount = useMemo(() => (sessions || []).filter((s) => s.originator === HANDED_BY).length, [sessions]);

  // A link, a new task or a dismissal: update the row and the open detail in
  // place (the server has already written it).
  const onTracked = useCallback((id: string, t: TrackingState) => {
    const tracked = t.dismissed || t.tasks.length > 0 || t.missions.length > 0;
    setSessions((rows) => (rows ? rows.map((r) => (r.sessionId === id ? { ...r, ...t, tracked: tracked || !!r.job } : r)) : rows));
    setDetail((d) => (d && d.sessionId === id ? { ...d, ...t, tracked } : d));
  }, []);

  const filtered = useMemo(() => {
    let out = deep ? deep.rows || [] : sessions || [];
    if (kind === "interactive") out = out.filter((s) => !s.job);
    if (kind === "scheduled") out = out.filter((s) => s.job);
    if (kind === "untracked") out = out.filter(isUntracked);
    if (kind === "yours") out = out.filter((s) => s.originator !== HANDED_BY);
    if (kind === "handed") out = out.filter((s) => s.originator === HANDED_BY);
    if (project !== "all") out = out.filter((s) => projectBase(s.cwd) === project);
    if (!deep && debouncedSearch.trim()) {
      const terms = debouncedSearch.toLowerCase().split(/\s+/).filter(Boolean);
      out = out.filter((s) => {
        const hay = [rowLabel(s), projectBase(s.cwd), s.sessionId, s.model, s.root].filter(Boolean).join(" ").toLowerCase();
        return terms.every((t) => hay.includes(t));
      });
    }
    return out;
  }, [sessions, deep, kind, project, debouncedSearch]);

  // Groups: interactive sessions by the workspace day they started on (the
  // Started column; a session resumed today stays under its own day), then
  // scheduled runs by job with their cost; none for deep-search results (they
  // are ordered by relevance).
  const groups = useMemo(() => {
    if (deep) return [{ key: "matches", label: `Matches · ${filtered.length}`, rows: filtered }];
    const interactive: SessionListRow[] = [];
    const byJob = new Map<string, SessionListRow[]>();
    for (const s of filtered) {
      if (s.job) {
        const j = String(s.job);
        if (!byJob.has(j)) byJob.set(j, []);
        byJob.get(j)!.push(s);
        continue;
      }
      interactive.push(s);
    }
    return [
      ...groupByDay(interactive, (s) => s.startTime ?? s.mtime, dateInZone(new Date(), zone), zone).map((g) => ({ key: `day:${g.key}`, label: `${g.label} · ${g.rows.length}`, rows: g.rows })),
      ...[...byJob.entries()].map(([job, rows]) => {
        const cost = rows.reduce((n, r) => n + (r.run?.costUsd ?? 0), 0);
        return { key: `job:${job}`, label: `Scheduled · ${job} · ${rows.length} run${rows.length === 1 ? "" : "s"}${cost ? ` · ${formatCost(cost)}` : ""}`, rows };
      }),
    ];
  }, [filtered, deep, zone]);

  const heading = (sub: string) => (
    <>
      <RecordTitle />
      <PageHeading title="Activity" sub={sub} />
    </>
  );
  if (listError && !sessions) {
    return (
      <div className="sessions-shell">
        {heading(`${agent.label} transcripts on this machine`)}
        <AgentTabs current={agent.id} tabs={tabs} />
        <AgentTabs current={agent.id} tabs={tabs} count={tabs.find((t) => t.id === agent.id)?.count ?? 0} />
        <ErrorBlock title={`${agent.label} sessions could not be loaded`} source={agent.source}>
          {listError}. Sessions are read from {agent.source}; nothing was changed.
        </ErrorBlock>
      </div>
    );
  }
  if (!sessions)
    return (
      <div className="sessions-shell">
        {heading(`${agent.label} transcripts on this machine`)}
        <AgentTabs current={agent.id} tabs={tabs} />
        <LoadingBlock title={`Reading ${agent.label} sessions`} rows={3} />
      </div>
    );

  const total = deep ? (deep.rows?.length ?? 0) : sessions.length;
  // The rows in the order the list shows them (Up/Down in the register steps through these).
  const order = groups.flatMap((g) => g.rows.map((r) => r.sessionId));
  const folders = new Set(sessions.map((s) => s.root).filter(Boolean)).size;
  const sub = [`${sessions.length} ${agent.label} session${sessions.length === 1 ? "" : "s"} on this machine`, isClaude && untrackedCount ? `${untrackedCount} untracked` : null, folders > 1 ? `read from ${folders} folders` : null].filter(Boolean).join(" · ");

  return (
    <div className="sessions-shell">
      {heading(sub)}
      <div className="sessions-toolbar">
        <input
          type="search"
          placeholder={phone ? "Filter…" : "Filter by label, project, id or model · Enter searches transcripts"}
          title="Filter by label, project, id or model · Enter searches transcripts"
          value={search}
          onChange={(e) => {
            onSearchChange(e.target.value);
            if (!e.target.value) clearDeep();
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") runDeepSearch(search);
            if (e.key === "Escape" && deep) clearDeep();
          }}
          aria-label="Filter sessions; press Enter to search every transcript: your messages, replies and tool calls"
        />
        {/* Both agent switches are drawn and CSS shows the one for the width, so a phone never paints the desktop one first. */}
        <AgentTabs current={agent.id} tabs={tabs} count={filtered.length} />
        <CompactFilters summary={project !== "all" || kind !== "all" ? "On" : undefined}>
          <Select
            aria-label="Project"
            value={project}
            options={projects.map((p) => ({
              value: p,
              label: p === "all" ? "Project: all" : p,
              hint: p === "all" ? sessions.length : sessions.filter((s) => projectBase(s.cwd) === p).length,
            }))}
            onChange={setProject}
          />
          <Segmented
            className="ss-kinds"
            label="Which sessions"
            value={kind}
            onSelect={(id) => setKind(id as Kind)}
            options={kinds.map((k) => ({
              id: k.id,
              label: k.label,
              title: k.title,
              count:
                k.id === "untracked" ? untrackedCount
                : k.id === "scheduled" ? scheduledCount
                : k.id === "interactive" ? interactiveCount
                : k.id === "handed" ? handedCount
                : k.id === "yours" ? sessions.length - handedCount
                : sessions.length,
            }))}
          />
        </CompactFilters>
        <AgentTabs current={agent.id} tabs={tabs} />
        {deep ? (
          <button type="button" className="abtn abtn--small" onClick={clearDeep}>
            Clear search
          </button>
        ) : null}
      </div>

      {isClaude && untrackedCount > 0 && kind !== "untracked" && !deep ? (
        <p className="jattn ss-notice" role="status" data-all={filtered.length > 0 && filtered.every(isUntracked) ? "" : undefined}>
          <span>
            {untrackedCount} session{untrackedCount === 1 ? "" : "s"} from the last {UNTRACKED_DAYS} days {untrackedCount === 1 ? "is" : "are"} not linked to a task or a session log
          </span>
          <button type="button" className="a-link" onClick={() => setKind("untracked")}>
            Show them
          </button>
        </p>
      ) : null}

      <div className="sessions-body">
        {deep?.error ? <ErrorBlock title="The transcript search failed" source={agent.source}>{deep.error}</ErrorBlock> : null}
        {deep && deep.rows === null ? (
          <LoadingBlock title="Reading every transcript" detail="This can take a few seconds." rows={2} />
        ) : (
          <RegisterSplit
            label="Sessions"
            param="id"
            shallow
            keepUnlisted
            backLabel="Sessions"
            ids={order}
            empty={
              <EmptyBlock title={sessions.length === 0 ? `No ${agent.label} sessions` : "No sessions to show"}>
                {deep
                  ? `No session mentions every term, in your messages, ${agent.speaker}'s replies or its tool calls.`
                  : kind === "untracked"
                    ? `Every interactive session from the last ${UNTRACKED_DAYS} days belongs to a task or a mission log, or was dismissed.`
                    : kind === "scheduled"
                    ? "No scheduled-run transcripts in this list. Claude Code deletes transcripts after its cleanup period (30 days by default)."
                    : sessions.length === 0
                    ? `No ${agent.label} sessions in ${agent.source}.`
                    : "No sessions match."}
              </EmptyBlock>
            }
            list={(reg) => (
              <div className="sessions-list" data-detail={reg.selectedId ? "true" : undefined}>
                <div className="ss-cols" aria-hidden="true">
                  <span>Session</span>
                  <span className="ss-c-proj">Project</span>
                  <span className="ss-c-kind">Kind</span>
                  <span className="ss-c-model">Model</span>
                  <span className="ss-c-start">Started</span>
                  <span className="ss-c-len">Length</span>
                  <span className="ss-c-cost">Cost</span>
                  <span className="ss-c-track">Tracking</span>
                </div>
                {groups.map((g) => (
                  <div key={g.key} role="group" aria-label={g.label}>
                    <div className="sessions-bucket">{g.label}</div>
                    {g.rows.map((s) => (
                      <SessionRowItem key={s.sessionId} s={s} active={reg.selectedId === s.sessionId} rowProps={reg.rowProps(s.sessionId)} agent={agent} />
                    ))}
                  </div>
                ))}
                <p className="ss-foot">
                  {deep
                    ? deep.rows === null
                      ? `searching transcripts for "${deep.query}"…`
                      : `${filtered.length} session${filtered.length === 1 ? "" : "s"} mention "${deep.query}" (your messages, replies or tool calls)`
                    : `${filtered.length} of ${total}${total >= LIST_LIMIT ? ` (the ${LIST_LIMIT} most recent)` : ""}${folders > 1 ? ` · read from ${folders} folders` : ""}`}
                </p>
              </div>
            )}
            inspector={(id, reg) => {
              const row = sessions.find((r) => r.sessionId === id) ?? null;
              return (
                <RegisterInspector
                  recordKey={`${MARK[agent.id] ?? agent.id} · ${id.slice(0, 8)}`}
                  tag={row && isClaude ? <TrackingTag s={row} state={rowState(row)} /> : undefined}
                  title={detail && detail.sessionId === id ? rowLabel(detail) : row ? rowLabel(row) : "Session"}
                  meta={agent.label}
                >
                  <InspectedId id={id} onId={setSelectedId} />
                  <SessionDetailPane
                    key={id}
                    embedded
                    detail={detail}
                    loading={detailLoading}
                    error={detailError}
                    onClose={reg.close}
                    agent={agent}
                    tracking={
                      isClaude && (row || (detail && detail.sessionId === id)) ? (
                        <SessionTracking
                          sessionId={id}
                          label={rowLabel(row ?? detail ?? { sessionId: id })}
                          job={row?.job ?? null}
                          tracking={{
                            tasks: (row ?? detail)?.tasks ?? [],
                            missions: (row ?? detail)?.missions ?? [],
                            dismissed: !!(row ?? detail)?.dismissed,
                          }}
                          onChange={(t) => onTracked(id, t)}
                        />
                      ) : null
                    }
                  />
                </RegisterInspector>
              );
            }}
          />
        )}
      </div>
    </div>
  );
}
