// Pure formatting helpers shared by the Phase-4b pages (Overview / Inbound /
// Sessions). No React / no DOM — unit-testable and reusable. Ports the inline
// helpers the old vanilla pages duplicated (page-overview.js / page-sessions.js)
// so the React pages format ages, tokens, cost, and durations identically.

/** Relative age with " ago" suffix: "12m ago", "3h ago", "2d ago". "" if absent. */
export function ageLabel(iso: string | null | undefined): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  const ms = Date.now() - t;
  if (ms < 0) return "soon";
  const min = Math.round(ms / 60000);
  if (min < 1) return "just now";
  if (min < 60) return `${min}m ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.round(hr / 24);
  if (day < 14) return `${day}d ago`;
  const wk = Math.round(day / 7);
  return `${wk}w ago`;
}

/** "Wednesday, June 10" — long weekday + month + day for the greeting line. */
export function formatLongDate(d = new Date()): string {
  return d.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
}

/** "3:24 PM" — local 12h time for the greeting clock. */
export function formatTime12(d = new Date()): string {
  return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

/** Last path segment of a cwd: "C:/.../dodd" -> "dodd". */
export function projectBase(cwd: string | null | undefined): string {
  if (!cwd) return "?";
  return cwd.split(/[\\/]/).filter(Boolean).pop() || "?";
}

/** Token count -> "1.2M" / "34K" / "812". */
export function formatTokens(n: number | null | undefined): string {
  if (!n) return "0";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}K`;
  return String(n);
}

/** USD cost -> "$0.00" / "<$0.01" / "$1.23". */
export function formatCost(usd: number | null | undefined): string {
  if (!usd) return "$0.00";
  if (usd < 0.01) return "<$0.01";
  return `$${usd.toFixed(2)}`;
}

/** Elapsed between two ISO timestamps: "42s", "12m", "1h 4m". "" if unknown. */
export function formatSpan(start?: string | null, end?: string | null): string {
  if (!start || !end) return "";
  const ms = Date.parse(end) - Date.parse(start);
  if (!Number.isFinite(ms) || ms <= 0) return "";
  const sec = Math.round(ms / 1000);
  if (sec < 60) return `${sec}s`;
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}m`;
  const hr = Math.floor(min / 60);
  return `${hr}h ${min % 60}m`;
}

/** A session's label: the job for a scheduled Dodd run, else the reader's pick. */
export function rowLabel(s: { job?: string | null; label?: string }): string {
  return s.job ? `Scheduled run: ${s.job}` : cleanLabel(s.label || "") || "(no label)";
}

/** The first message as a readable title: pasted-content tags become
 *  "[pasted]", and the quote bars a terminal paste leaves (▎ │ |) go. */
export function cleanLabel(label: string): string {
  return label
    // A whole paste collapses; one cut off by the label's length keeps its text.
    .replace(/<pasted_content\b[^>]*>[\s\S]*?<\/pasted_content[^>]*>/g, " [pasted] ")
    .replace(/<\/?[a-z][\w-]*(?:\s[^>]*)?>/gi, " ")
    .replace(/^[\s▎▍▌│|>]+/, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** The command that reopens a session (Claude Code's by default). --resume
 *  finds a session by its project folder, so it changes there first; the `;`
 *  works in both PowerShell and bash. */
export function resumeCommand(s: { sessionId: string; cwd?: string | null }, resume: (id: string) => string = (id) => `claude --resume ${id}`): string {
  return s.cwd ? `cd "${s.cwd}"; ${resume(s.sessionId)}` : resume(s.sessionId);
}

/** Join messages into one sentence part: each loses its own closing period, so the sentence's final "." is the only one ("a; b" + "."). */
export function joinMessages(items: readonly string[], separator = "; "): string {
  return items.map((m) => m.trim().replace(/[.\s]+$/, "")).join(separator);
}
