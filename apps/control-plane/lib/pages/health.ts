// The loaders of Health (Knowledge): what is structurally wrong and who fixes it, one row for each check that found something or could
// not run, and one check with the things it found. What a check means and where it belongs is lib/health-checks.ts; what it reads,
// lib/data/health.ts. Pinned by scripts/health-page.selftest.ts.

import { loadHealth } from "@/lib/data/health";
import type { CheckId, Health, HealthCheck, HealthItem, HealthUnread } from "@/lib/health-checks";
import { classifyItem } from "@/lib/scan";
import { placeOf, shortName, typeLabel } from "./library-fields";
import { pageLoader, type PageError } from "./page-view";
import { recordLoader } from "./record-view";
import { counted } from "./words";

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
export interface HealthProblem extends ListedProblem, Pick<HealthCheck, "meaning" | "fixes" | "more"> {
  /** `type`: what kind of record it is ("Report"), where it is one. */
  items: (HealthItem & { type?: string })[];
}

async function run(): Promise<Health> {
  try {
    return await loadHealth();
  } catch (err) {
    // The system's own words name a full path.
    throw new Error(`The checks stopped (${(err as NodeJS.ErrnoException)?.code ?? "unknown reason"}). Retry, or start Dodd again.`);
  }
}

/** What kind of record an address opens, in the Library's words. */
function typeAt(href: string | null): string | undefined {
  const { pathname, searchParams } = new URL(href ?? "/", "http://dodd");
  const kind = pathname === "/library" ? classifyItem(searchParams.get("item") ?? "")?.kind
    : { missions: "mission", inbox: "inbox-item", roadmaps: "roadmap", library: "lesson", projects: "project" }[pathname.split("/")[1]!];
  return kind && typeLabel(kind);
}

const listed = ({ id, title, group, severity, count }: HealthCheck, { unread }: Health): ListedProblem =>
  ({ id, title, group, severity, count, incomplete: count !== null && unread.some((u) => u.checks.includes(id)) });

/** What a folder of content/ or a group of checks is called in a sentence. */
const CALLED: Record<string, string> = {
  content: "All notes", missions: "Missions", vault: "Vault", "ops-runs": "Reports", inbox: "Brain dump", tasks: "Tasks", projects: "Projects", roadmaps: "Roadmaps",
  outcomes: "Decision outcomes", knowledge: "Lessons and session logs", lessons: "Lessons", links: "Links between files", activation: "Approved skills",
  ".claude/skills": "Skills of .claude", ".agents/skills": "Skills of .agents",
};
const SESSION = /^missions\/[^/]+\/sessions\/[^/]+$/;

/** What could not be read, by a name that means something; where it lies and what is wrong are in the fold. Session logs are only counted:
 *  a session's title says nothing about a file that is damaged. `also`: what is said of the checks after that. */
function named(unread: readonly HealthUnread[], also: (checks: CheckId[]) => string[] = () => []): PageError[] {
  // "CLAUDE.md" and what it loads, content.yaml and the skills lie outside content/.
  const outside = ({ place, checks }: HealthUnread) => place.startsWith(".") || place === "content.yaml" || checks.every((id) => id === "loaded-size");
  const where = (u: HealthUnread) => {
    // "../plans" is a folder of the workspace beside content/ that a link leads to.
    if (u.place.startsWith(".")) return `${u.place.replace(/^\.\.\//, "")}: ${u.reason}`;
    return outside(u) || Object.hasOwn(CALLED, u.place) || u.reason.includes(placeOf(u.place)) ? u.reason : `${placeOf(u.place)}: ${u.reason}`;
  };
  const logs = unread.filter((u) => SESSION.test(u.place));
  const rows = unread.filter((u) => !logs.includes(u)).map((u) => ({
    name: CALLED[u.place] ?? (u.source === u.place && (!outside(u) || u.place.startsWith("../")) ? shortName(u.place) : u.source), reason: [where(u), ...also(u.checks)].join(" "),
  }));
  if (logs.length) rows.push({ name: counted(logs.length, "session log"), reason: [...logs.map(where), ...also([...new Set(logs.flatMap((u) => u.checks))])].join(" ") });
  return rows;
}

export const loadHealthPage = pageLoader("Checks", { rows: [] } as HealthPage, async () => {
  const health = await run();
  const titles = (ids: CheckId[], ran: boolean) => health.checks.filter((c) => ids.includes(c.id) && (c.count !== null) === ran).map((c) => c.title).join(", ");
  const partial = named(health.unread, (checks) => {
    const [stopped, short] = [titles(checks, false), titles(checks, true)];
    return [stopped && `Could not run: ${stopped}.`, short && `May be incomplete: ${short}.`].filter(Boolean);
  });
  return { rows: health.checks.filter((c) => c.group !== "passing").map((c) => listed(c, health)), partial };
});

export const loadHealthProblem = recordLoader<HealthProblem>("Check", async (id) => {
  const health = await run();
  const check = health.checks.find((c) => c.id === id);
  if (!check) return null;
  const { meaning, fixes, items, more } = check;
  return { ...listed(check, health), meaning, fixes, items: items.map((item) => ({ ...item, type: typeAt(item.href) })), more, partial: named(health.unread.filter((u) => u.checks.includes(check.id))) };
});
