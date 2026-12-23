// The loaders of Health (Knowledge): what is structurally wrong and who fixes it, one row for each check that found something or could
// not run, and one check with the things it found. What a check means and where it belongs is lib/health-checks.ts; what it reads,
// lib/data/health.ts. Pinned by scripts/health-page.selftest.ts.

import { loadHealth } from "@/lib/data/health";
import type { CheckId, Health, HealthCheck, HealthGroup } from "@/lib/health-checks";
import { pageLoader, type PageError } from "./page-view";
import { recordLoader } from "./record-view";

export interface ListedProblem extends Pick<HealthCheck, "id" | "title" | "group" | "severity"> {
  /** null: the check could not run. */
  count: number | null;
  /** Something it reads could not be read, so there may be more than it found. */
  incomplete: boolean;
}
export interface HealthPage {
  rows: ListedProblem[];
}
/** One check, also one that finds nothing (any more): a link to it stays good. */
export interface HealthProblem extends ListedProblem, Pick<HealthCheck, "meaning" | "fixes" | "items" | "more"> {}

/** The groups in the order of the page. A check that finds nothing is in none of them. */
export const GROUPS: Record<Exclude<HealthGroup, "passing">, string> = { "needs-you": "Needs you", agents: "Agents can fix", info: "For information" };

async function run(): Promise<Health> {
  try {
    return await loadHealth();
  } catch (err) {
    // The system's own words name a full path.
    throw new Error(`The checks stopped (${(err as NodeJS.ErrnoException)?.code ?? "unknown reason"}). Retry, or start Dodd again.`);
  }
}

const listed = ({ id, title, group, severity, count }: HealthCheck, { unread }: Health): ListedProblem =>
  ({ id, title, group, severity, count, incomplete: count !== null && unread.some((u) => u.checks.includes(id)) });

export const loadHealthPage = pageLoader("Checks", { rows: [] } as HealthPage, async () => {
  const health = await run();
  const titles = (ids: CheckId[], ran: boolean) => health.checks.filter((c) => ids.includes(c.id) && (c.count !== null) === ran).map((c) => c.title).join(", ");
  const partial: PageError[] = health.unread.map(({ source, reason, checks }) => {
    const [stopped, short] = [titles(checks, false), titles(checks, true)];
    return { name: source, reason: [reason, stopped && `Could not run: ${stopped}.`, short && `May be incomplete: ${short}.`].filter(Boolean).join(" ") };
  });
  return { rows: health.checks.filter((c) => c.group !== "passing").map((c) => listed(c, health)), partial };
});

export const loadHealthProblem = recordLoader<HealthProblem>("Check", async (id) => {
  const health = await run();
  const check = health.checks.find((c) => c.id === id);
  if (!check) return null;
  const { meaning, fixes, items, more } = check;
  return { ...listed(check, health), meaning, fixes, items, more, partial: health.unread.filter((u) => u.checks.includes(check.id)).map(({ source, reason }) => ({ name: source, reason })) };
});
