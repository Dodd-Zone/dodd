// Pure formatting helpers for the Pulse job-health view. No React / no DOM, so
// they stay unit-testable and reusable. All inputs are defensive — run-state
// timestamps can be null/empty/unparseable when the store is cold.

/** Relative time from an ISO string: "12m ago", "3h ago", "2d ago", "just now". */
export function relativeTime(iso: string | null | undefined): string {
  if (!iso) return "never";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "—";
  const diff = Date.now() - t;
  const future = diff < 0;
  const ms = Math.abs(diff);
  const sec = Math.round(ms / 1000);
  if (sec < 45) return future ? "in moments" : "just now";
  const min = Math.round(sec / 60);
  if (min < 60) return future ? `in ${min}m` : `${min}m ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return future ? `in ${hr}h` : `${hr}h ago`;
  const day = Math.round(hr / 24);
  return future ? `in ${day}d` : `${day}d ago`;
}

/** Humanize a due timestamp for the "next due" line: "in 2h", "overdue 5m", "—". */
export function dueLabel(iso: string | null | undefined): string {
  if (!iso) return "—";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "—";
  const diff = t - Date.now();
  if (diff <= 0) {
    const rel = relativeTime(iso).replace(/ ago$/, "");
    return `overdue ${rel}`;
  }
  return relativeTime(iso); // already "in Xm/Xh/Xd"
}

/** The "next due" line for a job, honest about jobs this scheduler does not
 *  fire: a switched-off job keeps a stale next_due_at in run-state, and a job
 *  managed elsewhere never gets one, so neither may read "overdue". */
export function nextDueLabel(
  st: { enabled: boolean; managedBy: string; nextDueAt: string | null; late?: boolean },
  scheduler: { off?: boolean; paused?: boolean } = {},
): string {
  if (st.managedBy !== "jobs") return `runs on ${st.managedBy}'s scheduler`;
  if (!st.enabled) return "off";
  // A switched-on job whose scheduler is off or paused has no next run: a stale time would promise one.
  if (scheduler.off) return "not scheduled";
  if (scheduler.paused) return "paused";
  const due = st.nextDueAt ? Date.parse(st.nextDueAt) : NaN;
  // Past its fire: inside the grace the scheduler's sweep is still expected
  // to run it; past the grace (st.late, computed by @dodd/jobs) it is late.
  if (Number.isFinite(due) && due <= Date.now()) {
    return st.late ? `late ${relativeTime(st.nextDueAt).replace(/ ago$/, "")}` : "due now";
  }
  return dueLabel(st.nextDueAt);
}

/** The Jobs row's "Next run" fact: "unavailable" without run state, "none" for a tracked job with no next due time. */
export function nextRunFact(st: Parameters<typeof nextDueLabel>[0] | null | undefined, scheduler: { off?: boolean; paused?: boolean } = {}): string {
  if (!st) return "unavailable";
  const next = nextDueLabel(st, scheduler);
  return next === "—" ? "none" : next;
}

/** Dollars for a cost column: "$1.57", "<$0.01", "$0". */
export function formatCost(usd: number | null | undefined): string {
  if (usd == null || Number.isNaN(usd)) return "—";
  if (usd === 0) return "$0";
  if (usd < 0.01) return "<$0.01";
  return `$${usd.toFixed(2)}`;
}

/** Compact duration from a ms count: "820ms", "4.2s", "3m 12s", "1h 4m". */
export function formatDuration(ms: number | null | undefined): string {
  if (ms == null || Number.isNaN(ms)) return "—";
  if (ms < 1000) return `${ms}ms`;
  const sec = ms / 1000;
  if (sec < 60) return `${sec.toFixed(1)}s`;
  const min = Math.floor(sec / 60);
  const remSec = Math.round(sec % 60);
  if (min < 60) return `${min}m ${remSec}s`;
  const hr = Math.floor(min / 60);
  return `${hr}h ${min % 60}m`;
}

/** Token count -> "12.3k" style for chips. */
export function formatTokens(n: number | null | undefined): string | null {
  if (n == null || Number.isNaN(n)) return null;
  if (n < 1000) return String(n);
  return `${(n / 1000).toFixed(1)}k`;
}
