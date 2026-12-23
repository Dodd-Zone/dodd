"use client";

// Sessions detail pane: one session from /api/sessions?detail=<id> (Claude
// Code's, or another agent's with &agent=; the agent names who replies).
//
// The conversation is the main content: what you typed and what Claude
// replied, in order, with each reply's tool calls folded into a chip line
// ("Bash ×3 · Edit ×1") between its text. The numbers sit in one compact
// strip above it; the full call list is a second tab, where a chip opens the
// calls of that tool (or every errored or blocked call) with the error or the
// block reason in full.
//
// The header carries what the session cost: exact for a scheduled run (its
// run-state row, joined on the session id, holds claude's total_cost_usd),
// otherwise the transcript's own cost field when it has one.

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { SessionDetail, SessionMessage, SessionToolCall } from "@/lib/types";
import { projectBase, formatTokens, formatSpan, rowLabel } from "@/lib/page-format";
import { formatCost } from "@/lib/pulse-format";
import { CopyResume } from "@/components/sessions/CopyResume";
import { SESSION_AGENTS, type SessionAgent } from "@/lib/session-agents";
import { nextTabIndex } from "@/components/ui/Tabs";
import { SafeMarkdown as TranscriptText, type SafeMarkdownLinks } from "@/components/ui/SafeMarkdown";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import { whenInZone } from "@/lib/zone-time";

const TABS = ["conversation", "tools"] as const;
const BLOCKED = "__blocked__";
const ERRORS = "__errors__";

/** Times on the workspace's clock in the list's format ("08:14", "6 Dec, 19:40"), not the browser's locale (design review S7). */
function useWhen(): (ts: string | null | undefined) => string {
  const zone = useWorkspaceZone();
  return (ts) => whenInZone(ts, zone);
}

function CallList({ calls }: { calls: SessionToolCall[] }) {
  const when = useWhen();
  if (!calls.length) return <p className="hint">No calls recorded (the list keeps the first 400).</p>;
  return (
    <ol className="sessions-calls">
      {calls.map((c) => (
        <li key={c.id} data-state={c.blocked ? "blocked" : c.error ? "error" : undefined}>
          {/* Calls are seconds apart, so their times keep the seconds (a zone offset is whole minutes). */}
          <span className="sessions-call-time">{c.timestamp ? `${when(c.timestamp)}:${String(new Date(c.timestamp).getUTCSeconds()).padStart(2, "0")}` : ""}</span>
          <span className="sessions-call-name">{c.name}</span>
          {c.sidechain ? <span className="pill">subagent</span> : null}
          <span className="sessions-call-input">{c.input}</span>
          {c.result ? (
            <span className="sessions-call-result">
              {c.blocked ? "blocked: " : "error: "}
              {c.result}
            </span>
          ) : null}
        </li>
      ))}
    </ol>
  );
}

const CONTENT_TOP = /^(missions|vault|inbox|projects|decisions|learnings|ops-runs|tasks)\/.+\.md$/i;

/** [label](path) in a transcript: a markdown file under content/ opens in the
 *  Library; anything else shows its label, with the path as the tooltip. */
const pathLinks: SafeMarkdownLinks = {
  path: (path, label, key) => {
    const p = path.replace(/\\/g, "/").replace(/^\.\//, "");
    // Only the content folders: a code repo's docs/foo.md is not a Library item.
    const m = /(?:^|\/)content\/(.+\.md)$/i.exec(p) ?? (CONTENT_TOP.test(p) ? [p, p] : null);
    return m ? (
      <a key={key} href={`/library?item=${encodeURIComponent(m[1])}`} title={`Open ${m[1]} in the Library`}>
        {label}
      </a>
    ) : (
      <span key={key} className="tx-path" title={path}>
        {label}
      </span>
    );
  },
};

function duration(ms?: number): string {
  if (!ms) return "";
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

/** A background agent finishing, an interrupt, a notice: the harness talking, not you. */
function EventCard({ e, speaker }: { e: Extract<SessionMessage, { role: "event" }>; speaker: string }) {
  const when = useWhen();
  if (e.kind === "interrupted") {
    return <li className="sd-divider" data-tone="warn">You interrupted {speaker} {when(e.timestamp)}</li>;
  }
  const facts = [
    e.toolUses != null ? `${e.toolUses} tool use${e.toolUses === 1 ? "" : "s"}` : null,
    e.tokens != null ? `${formatTokens(e.tokens)} tokens` : null,
    duration(e.durationMs) || null,
  ].filter(Boolean);
  const failed = e.status && !/^(completed|success|done)$/i.test(e.status);
  return (
    <li className="sd-event" data-state={failed ? "failed" : undefined}>
      <span className="sd-event-icon" aria-hidden="true">
        {e.kind === "task" ? "◆" : "•"}
      </span>
      <div className="sd-event-body">
        <div className="sd-event-head">
          <span className="sd-event-kind">{e.kind === "task" ? (e.taskType ? e.taskType.replace(/-/g, " ") : "agent") : (e.taskType ?? "notice").replace(/-/g, " ")}</span>
          {e.status ? <span className="sd-event-status">{e.status}</span> : null}
          <span className="sd-when">{when(e.timestamp)}</span>
        </div>
        {e.summary ? <div className="sd-event-summary">{e.summary}</div> : null}
        {facts.length ? <div className="sd-event-facts">{facts.join(" · ")}</div> : null}
      </div>
    </li>
  );
}

function Conversation({ messages, speaker }: { messages: SessionMessage[]; speaker: string }) {
  const when = useWhen();
  if (!messages.length) return <div className="card-empty">Nothing was said in this session.</div>;
  return (
    <ol className="sd-thread">
      {messages.map((m, i) => {
        if (m.role === "event") return <EventCard key={i} e={m} speaker={speaker} />;
        if (m.role === "gap") {
          return (
            <li key={i} className="sd-divider">
              {m.omitted} message{m.omitted === 1 ? "" : "s"} in the middle are not shown
            </li>
          );
        }
        if (m.role === "compact") {
          return (
            <li key={i} className="sd-divider">
              Context compacted {when(m.timestamp)}
            </li>
          );
        }
        if (m.role === "user") {
          return (
            <li key={i} className="sd-msg" data-role="user">
              <div className="sd-msg-head">
                <span className="sd-who">You</span>
                <span className="sd-when">{when(m.timestamp)}</span>
              </div>
              {m.command ? <code className="sd-cmd">{m.text}</code> : <TranscriptText text={m.text} truncated={m.truncated} links={pathLinks} />}
            </li>
          );
        }
        return (
          <li key={i} className="sd-msg" data-role="assistant">
            <div className="sd-msg-head">
              <span className="sd-who">{speaker}</span>
              <span className="sd-when">{when(m.timestamp)}</span>
            </div>
            {m.parts.map((p, pi) =>
              p.type === "text" ? (
                <TranscriptText key={pi} text={p.text} truncated={p.truncated} links={pathLinks} />
              ) : (
                <div key={pi} className="sd-toolrun" aria-label="Tool calls">
                  {Object.entries(p.calls).map(([name, n]) => (
                    <span key={name} className="sd-toolchip" title={name}>
                      {/* mcp__<server>__<tool>: the tool name is enough here. */}
                      {name.split("__").pop()}
                      {n > 1 ? <em>×{n}</em> : null}
                    </span>
                  ))}
                </div>
              ),
            )}
          </li>
        );
      })}
    </ol>
  );
}

function Stat({ label, value, tone, title, onClick, expanded, controls }: { label: string; value: ReactNode; tone?: "danger" | "warn"; title?: string; onClick?: () => void; expanded?: boolean; controls?: string }) {
  const body = (
    <>
      <span className="sd-stat-value">{value}</span>
      <span className="sd-stat-label">{label}</span>
    </>
  );
  return onClick ? (
    <button type="button" className="sd-stat" data-tone={tone} title={title} onClick={onClick} aria-expanded={expanded} aria-controls={controls}>
      {body}
    </button>
  ) : (
    <span className="sd-stat" data-tone={tone} title={title}>
      {body}
    </span>
  );
}

export function SessionDetailPane({
  detail,
  loading,
  error,
  onClose,
  tracking,
  agent = SESSION_AGENTS[0],
  embedded = false,
}: {
  /** Drawn inside the shared Inspector, which carries the title and the close control. */
  embedded?: boolean;
  /** Whose session it is: who replies, how to resume it. Claude Code by default. */
  agent?: SessionAgent;
  detail: SessionDetail | null;
  loading: boolean;
  error: string | null;
  onClose: () => void;
  /** The tracking panel (link to a task, dismiss), shown under the header. */
  tracking?: ReactNode;
}) {
  const when = useWhen();
  const [tab, setTab] = useState<(typeof TABS)[number]>("conversation");
  const [openTool, setOpenTool] = useState<string | null>(null);
  // The token breakdown opens under the stats on a click, a tap or Enter, not only as a hover tooltip.
  const [tokensOpen, setTokensOpen] = useState(false);
  const tabBase = useId();
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const endRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  // The list sits under the whole chip cloud; bring it into view when a chip is picked.
  useEffect(() => {
    if (openTool) listRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [openTool]);

  const calls = useMemo(() => detail?.toolCalls ?? [], [detail]);
  const shown = useMemo(() => {
    if (!openTool) return [];
    if (openTool === BLOCKED) return calls.filter((c) => c.blocked);
    if (openTool === ERRORS) return calls.filter((c) => c.error && !c.blocked);
    return calls.filter((c) => c.name === openTool);
  }, [calls, openTool]);

  const close = embedded ? null : (
    <button type="button" className="btn" onClick={onClose}>
      Close
    </button>
  );

  if (loading) {
    return (
      <div className="sessions-detail-empty sd-loading" role="status">
        {close ? <div className="sd-head-actions">{close}</div> : null}
        <span className="page-loading-dot" aria-hidden="true" />
        <p>Reading the transcript…</p>
      </div>
    );
  }
  // A link to a session that is not here (another machine, or its transcript was cleaned up): say so.
  if ((error && /HTTP 404$/.test(error)) || (!error && !detail)) {
    return (
      <div className="sessions-detail-empty" role="status">
        {close ? <div className="sd-head-actions">{close}</div> : null}
        <p>Session not found</p>
        <p className="hint">No transcript for this session on this machine. It may be from another machine, or its transcript was deleted (Claude Code cleans up transcripts after 30 days by default).</p>
      </div>
    );
  }
  if (error) {
    return (
      <div className="sessions-detail-empty">
        {close ? <div className="sd-head-actions">{close}</div> : null}
        <p style={{ color: "var(--danger)" }}>Failed to load the session</p>
        <p className="hint sd-error">{error}</p>
      </div>
    );
  }
  if (!detail) return null; // unreachable: no detail is "not found" above; kept for the type

  const tokens = detail.tokens || {};
  const tokensTotal = (tokens.input || 0) + (tokens.output || 0) + (tokens.cacheRead || 0) + (tokens.cacheWrite || 0);
  // Every part the total adds up, cache writes included.
  const tokenBreakdown = `Input ${formatTokens(tokens.input)}, output ${formatTokens(tokens.output)}, cache read ${formatTokens(tokens.cacheRead)}, cache write ${formatTokens(tokens.cacheWrite)}`;
  const topics = (detail.topics || []).slice(0, 12);
  const summary = detail.toolSummary || [];
  // Absent when the agent's transcripts do not record refused calls (Codex).
  const blockedKnown = detail.blockedCount !== undefined;
  const blocked = detail.blockedCount || 0;
  const callErrors = calls.filter((c) => c.error && !c.blocked).length;
  // Calls that failed (blocked ones are counted apart). The transcript's own
  // errorCount also counts any stderr output, so a noisy Bash read as 44 errors
  // where 5 calls failed.
  const errors = summary.reduce((n, t) => n + t.errors - t.blocked, 0);
  const run = detail.run;
  const messages = detail.messages ?? [];
  const turns = detail.turnCount ?? (detail.userMessages || []).filter((m) => !m.isMeta).length;
  const span = formatSpan(detail.startTime, detail.endTime);
  const cost =
    run?.costUsd != null
      ? `${formatCost(run.costUsd)} (run #${run.id})`
      : detail.costUSD
        ? formatCost(detail.costUSD)
        : null;

  // The WAI-ARIA tabs pattern (the shared Tabs'): one Tab stop, arrows, Home and End move and select.
  const onTabKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const next = nextTabIndex(e.key, TABS.indexOf(tab), TABS.length);
    if (next == null) return;
    e.preventDefault();
    setTab(TABS[next]);
    tabRefs.current[next]?.focus();
  };

  const openCalls = (key: string) => {
    setTab("tools");
    setOpenTool(key);
  };

  return (
    <div className="sd" data-embedded={embedded || undefined}>
      <header className="sd-head">
        {embedded ? null : <div className="sd-title">{rowLabel(detail)}</div>}
        <div className="sd-head-actions">
          {/* A subagent goes on only in the session that started it. */}
          {detail.parent ? null : <CopyResume session={detail} agent={agent} />}
          {close}
        </div>
        <div className="sd-sub">
          <span className="sd-proj">{projectBase(detail.cwd)}</span>
          {detail.model ? <span className="pill">{detail.model}</span> : null}
          {detail.root ? <span className="pill" title={detail.root}>{projectBase(detail.root)}</span> : null}
          {detail.originator === "Claude Code" ? <span className="pill" title="Claude Code handed this task to Codex (the codex plugin)">from Claude Code</span> : null}
          {detail.startTime ? <span>{when(detail.startTime)}</span> : null}
          {span ? <span>{span}</span> : null}
          {cost ? <span title={run ? "claude's total_cost_usd for this run, from run-state" : undefined}>{cost}</span> : null}
          {run?.status === "failed" ? <span className="pill danger">run failed</span> : run?.degraded ? <span className="pill warn">run degraded</span> : null}
          <span className="mono sd-id" title="Session id">
            {detail.sessionId}
          </span>
        </div>
      </header>

      {tracking}

      <div className="sd-stats">
        <Stat label="turns" value={turns} />
        <Stat label="errors" value={errors} tone={errors ? "danger" : undefined} onClick={callErrors ? () => openCalls(ERRORS) : undefined} />
        {blockedKnown ? <Stat label="blocked" value={blocked} tone={blocked ? "warn" : undefined} onClick={blocked ? () => openCalls(BLOCKED) : undefined} /> : null}
        <Stat
          label={`tokens · ${formatTokens(tokens.output)} out`}
          value={formatTokens(tokensTotal)}
          title={tokenBreakdown}
          onClick={() => setTokensOpen((v) => !v)}
          expanded={tokensOpen}
          controls={`${tabBase}-tokens`}
        />
        {detail.compactionCount ? <Stat label="compactions" value={detail.compactionCount} /> : null}
      </div>
      {tokensOpen ? <p className="sd-token-breakdown" id={`${tabBase}-tokens`}>{tokenBreakdown}</p> : null}

      <div className="sd-tabs">
        <div className="sd-tablist" role="tablist" aria-label="Session views" onKeyDown={onTabKey}>
          {TABS.map((t, i) => (
            <button
              key={t}
              ref={(el) => {
                tabRefs.current[i] = el;
              }}
              type="button"
              role="tab"
              id={`${tabBase}-tab-${t}`}
              aria-selected={tab === t}
              aria-controls={`${tabBase}-panel`}
              tabIndex={tab === t ? 0 : -1}
              className="sd-tab"
              onClick={() => setTab(t)}
            >
              {t === "conversation" ? "Conversation" : <>Tool calls <span className="sd-tab-count">{detail.toolUseCount || 0}</span></>}
            </button>
          ))}
        </div>
        {tab === "conversation" && messages.length > 6 ? (
          <button type="button" className="sd-jump" onClick={() => endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" })}>
            Jump to the end
          </button>
        ) : null}
      </div>

      <div className="sd-body" role="tabpanel" tabIndex={0} id={`${tabBase}-panel`} aria-labelledby={`${tabBase}-tab-${tab}`}>
        {tab === "conversation" ? (
          <Conversation messages={messages} speaker={agent.speaker} />
        ) : (
          <>
            {summary.length > 0 ? (
              <div className="sessions-tools">
                {blocked > 0 ? (
                  <button type="button" className="sessions-tool" data-state="blocked" aria-pressed={openTool === BLOCKED} onClick={() => setOpenTool(openTool === BLOCKED ? null : BLOCKED)}>
                    blocked ×{blocked}
                  </button>
                ) : null}
                {callErrors > 0 ? (
                  <button type="button" className="sessions-tool" data-state="error" aria-pressed={openTool === ERRORS} onClick={() => setOpenTool(openTool === ERRORS ? null : ERRORS)}>
                    errors ×{callErrors}
                  </button>
                ) : null}
                {summary.map((t) => (
                  <button
                    key={t.name}
                    type="button"
                    className="sessions-tool"
                    data-state={t.blocked ? "blocked" : t.errors ? "error" : undefined}
                    aria-pressed={openTool === t.name}
                    title={`${t.count} call${t.count === 1 ? "" : "s"}${t.errors ? `, ${t.errors} errored` : ""}${t.blocked ? `, ${t.blocked} blocked` : ""}`}
                    onClick={() => setOpenTool(openTool === t.name ? null : t.name)}
                  >
                    {t.name} ×{t.count}
                  </button>
                ))}
              </div>
            ) : (
              <div className="card-empty">No tool calls in this session.</div>
            )}
            {openTool ? (
              <div ref={listRef}>
                {(() => {
                  // The transcript reader keeps the first 400 calls (and every failed or blocked one).
                  const total = summary.find((t) => t.name === openTool)?.count;
                  return total && total > shown.length ? (
                    <p className="hint sd-hint">
                      Showing {shown.length} of {total} {openTool} calls: the first 400 calls of a session are kept, and every failed or blocked one.
                    </p>
                  ) : null;
                })()}
                <CallList calls={shown} />
              </div>
            ) : summary.length ? (
              <p className="hint sd-hint">Pick a tool to see its calls, with every error and block reason in full.</p>
            ) : null}
            {topics.length > 0 ? (
              <div className="sd-topics">
                <span className="section-label">Topics</span>
                {topics.map((t, i) => (
                  <span key={`${t.word}-${i}`} className="pill">
                    {t.word} {t.count}
                  </span>
                ))}
              </div>
            ) : null}
          </>
        )}
        <div ref={endRef} />
      </div>
    </div>
  );
}
