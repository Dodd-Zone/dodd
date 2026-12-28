// What Knowledge > Health shows: every check in one of four groups, with who fixes it (GET /api/health/content).
// Pure: lib/data/health.ts finds the items, this says what each check means and where it belongs.

export type HealthGroup = "needs-you" | "agents" | "info" | "passing";
export type HealthSeverity = "warn" | "info" | "ok";

export interface HealthItem { title: string; detail: string | null; href: string | null; since: string | null }

export interface HealthCheck {
  /** Stable, for ?problem=. */
  id: CheckId;
  title: string;
  group: HealthGroup;
  meaning: string;
  fixes: string;
  severity: HealthSeverity;
  /** Affected items; null: the check could not run. */
  count: number | null;
  /** At most 200, oldest first; ones without a date last. */
  items: HealthItem[];
  more: number;
}

/** `source`: its title, or else `place`, which is a file or a folder below content/, or the short name of a group of checks.
 *  `checks`: those that may be incomplete, or could not run, for this reason. */
export interface HealthUnread { source: string; place: string; reason: string; checks: CheckId[] }

export interface Health {
  checks: HealthCheck[];
  /** Numbers of checks, not of items; a check with count null is in none of the four. */
  counts: { needsYou: number; agents: number; info: number; passing: number };
  unread: HealthUnread[];
}

/** Only for what the report of the monthly maintenance names (packages/lessons/src/review.mjs). */
const MONTHLY = "Agents fix this in the monthly maintenance.";
const ASKED = "An agent repairs them when you ask.";

/** In the order the page shows them: id, group, severity, title, meaning, who fixes it and how. */
const CHECKS = [
  ["reports-unread", "needs-you", "warn", "Unread reports older than 7 days", "Reports from more than a week ago that are not marked read.", "You read them or mark them read in the Library."],
  ["review-waiting", "needs-you", "warn", "Review items waiting more than 7 days", "Decisions that have waited for you for more than a week.", "You decide them in Review."],
  ["lessons-unverified", "needs-you", "warn", "Lessons not verified for a long time", "Lessons that nobody has checked against the facts for a long time.", "You check each one and mark it verified, or ask an agent to."],
  ["wiki-links", "agents", "warn", "Broken wiki-links", "Links to a page that doesn't exist.", ASKED],
  ["file-links", "agents", "warn", "Broken links between files", "Links to a file or a heading that isn't there.", ASKED],
  ["mission-status", "agents", "warn", "Missions without a valid status", "Missions whose status is missing or unknown.", ASKED],
  ["session-logs", "agents", "warn", "Session logs missing or incomplete", "Sessions without a summary or a handoff, and logs that don't have the agreed form.", MONTHLY],
  ["vault-sources", "agents", "warn", "Vault sources that don't resolve", "Saved knowledge that names a source which can't be found.", MONTHLY],
  ["lessons", "agents", "warn", "Lesson problems", "Lessons with a mistake, a dead source, a missing successor or a twin.", MONTHLY],
  ["inbox-old", "agents", "warn", "Old inbox notes", "Notes that have waited in the inbox for more than two weeks.", "Agents sort them when you ask for a triage."],
  ["roadmaps", "agents", "warn", "Roadmap problems", "Roadmaps with an error, a missing task or a part nobody has updated.", ASKED],
  ["project-files", "agents", "warn", "Project files that can't be read", "A project whose settings file doesn't load.", "An agent repairs the file when you ask."],
  ["known-issues", "info", "info", "Known issues not seen recently", "Issues still marked open that haven't come up for a long time.", "The monthly maintenance asks whether to close them."],
  ["loaded-size", "info", "info", "Files every session loads need attention", "Files that each session reads first are missing, unapproved or too large.", "An agent shortens or repairs them; you approve outside imports."],
  ["activation", "info", "info", "Activation not delivered", "Skills, checks or apps that are withheld from sessions.", "Each row says why; an agent can repair it."],
] as const;

export type CheckId = (typeof CHECKS)[number][0];
/** The title of a check, for the name of the browser tab. */
export const checkTitle = (id: string) => CHECKS.find((c) => c[0] === id)?.[3];
export const HEALTH_ITEMS_LIMIT = 200;

const DAY = 86_400_000;

/** Whether `since` lies more than `days` back. A plain date counts in the owner's calendar, a time by the clock. */
export function olderThanDays(since: string | null, days: number, now: number, today: string): boolean {
  if (!since) return false;
  if (/^\d{4}-\d{2}-\d{2}$/.test(since)) return (Date.parse(today) - Date.parse(since)) / DAY > days;
  return now - Date.parse(since) > days * DAY;
}

/** What the part "Knowledge" of the former Health page held, in its order. These checks stand in several groups now. */
const KNOWLEDGE: readonly CheckId[] = ["lessons", "lessons-unverified", "known-issues", "session-logs", "vault-sources", "loaded-size"];

/** Where the old address of that part leads: its first check that found something, or else the first that could not run. `rows`: without those that find nothing. */
export function placeOfKnowledge(rows: readonly Pick<HealthCheck, "id" | "count">[]): CheckId | null {
  const listed = KNOWLEDGE.flatMap((id) => rows.find((r) => r.id === id) ?? []);
  return (listed.find((r) => r.count !== null) ?? listed[0])?.id ?? null;
}

/** By date, the ones without a date last. */
const oldestFirst = (a: HealthItem, b: HealthItem) =>
  a.since === b.since ? 0 : a.since === null ? 1 : b.since === null ? -1 : a.since < b.since ? -1 : 1;

/** `found`: each check's items, null when it could not run. A check that is left out isn't listed.
 *  `words`: who fixes a check, where that differs from the usual. */
export function buildHealth(found: Partial<Record<CheckId, HealthItem[] | null>>, unread: HealthUnread[], words: Partial<Record<CheckId, string>> = {}): Health {
  const checks: HealthCheck[] = [];
  const counts = { needsYou: 0, agents: 0, info: 0, passing: 0 };
  for (const [id, group, severity, title, meaning, fixes] of CHECKS) {
    const items = found[id];
    if (items === undefined) continue;
    const passing = items !== null && items.length === 0;
    const sorted = [...(items ?? [])].sort(oldestFirst);
    checks.push({
      id, title, meaning, fixes: words[id] ?? fixes,
      group: passing ? "passing" : group,
      severity: passing ? "ok" : severity,
      count: items === null ? null : items.length,
      items: sorted.slice(0, HEALTH_ITEMS_LIMIT),
      more: Math.max(0, sorted.length - HEALTH_ITEMS_LIMIT),
    });
    if (items !== null) counts[passing ? "passing" : group === "needs-you" ? "needsYou" : group] += 1;
  }
  return { checks, counts, unread };
}
