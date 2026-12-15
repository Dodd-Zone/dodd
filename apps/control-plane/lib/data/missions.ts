import "server-only";

// The Missions map: every mission as a territory, with the open tasks that name
// it (a task's `project` is the mission's folder name, the way tasks were filed
// before task projects, or its `links` has [[<folder name>]]) and the Needs-you items
// that concern those tasks as numbered flags. Nothing here is new data: it is
// the task store, the mission items and the Needs-you ranking read together.
// The flag number is the item's rank on Today, so the two pages agree.
//
// Dodd's own work (core 0.5.0) is mapped the same way in a second region: the
// meta initiatives, and the meta index for tasks filed under `meta`.
//
// What is not mapped: Needs-you items that do not name a task (jobs, lessons,
// sessions, reports) have no mission, so their flags sit on "Open ground".

import type { Task } from "@dodd/tasks";
import { compareTasks, isOpen, isOverdue, localDate, slugsNamedBy } from "@dodd/tasks/derive";
import type { Item } from "@/lib/scan";
import type { AttentionItem } from "@/lib/data/attention";
import { displayTitle } from "@/lib/format/display";
import type { InvestigationRow } from "@/lib/investigations";
import { investigationHref, MISSION_STATUS_OF_TRIAGE } from "@/lib/investigation-routes";

export interface MissionTask {
  id: string;
  title: string;
  /** "ai" when an agent can take it. */
  owner: "me" | "ai";
  status: string;
  due?: string;
  late: boolean;
}

export interface MissionFlag {
  /** Rank on Today. */
  rank: number;
  severity: "critical" | "attention" | "notice";
  title: string;
  href: string;
}

export interface MissionCard {
  id: string;
  /** A mission (content/missions/), a meta initiative (content/meta/initiatives/,
   *  core 0.5.0), the meta index itself, which holds the tasks filed under `meta`,
   *  or an investigation (content/vault/investigations/, v0.50). */
  kind: "mission" | "initiative" | "meta" | "investigation";
  slug: string;
  title: string;
  /** Where the card opens: the Library reader, or the investigation workbench. */
  href: string;
  /** Frontmatter status: draft, active, complete, on-hold (or whatever the file says).
   *  An investigation's triage state mapped onto these (MISSION_STATUS_OF_TRIAGE). */
  status: string;
  /** Frontmatter project: the task-settings project key the mission belongs to. */
  project?: string;
  mtime: number;
  /** Open tasks that name this mission, most urgent first. */
  tasks: MissionTask[];
  /** The most urgent open task's title, as the next step. */
  next: string | null;
  flags: MissionFlag[];
  /** Roadmap steps that name this mission (lib/mission-checkpoints.ts); absent for investigations. */
  checkpoints?: { done: number; total: number };
  /** Touched in the last 7 days. */
  recent: boolean;
}

export interface MissionsData {
  missions: MissionCard[];
  /** Dodd's own work: the meta initiatives, and the meta index when it exists. */
  initiatives: MissionCard[];
  /** Investigations, triaged on the mission lifecycle; each opens in the workbench. */
  investigations: MissionCard[];
  /** Needs-you items and open tasks that belong to no mission. */
  openGround: { flags: MissionFlag[]; tasks: MissionTask[]; moreTasks: number };
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const OPEN_GROUND_TASKS = 6;

function taskView(t: Task, today: string): MissionTask {
  return { id: t.id, title: t.title, owner: t.owner, status: t.status, due: t.due, late: isOverdue(t, today) };
}

const slugOf = (i: Item): string => (i as Item & { slug?: string }).slug ?? "";

export function buildMissions(
  items: Item[],
  tasks: Task[],
  attention: AttentionItem[],
  projects: { key: string; link?: string }[] = [],
  investigations: InvestigationRow[] = [],
): MissionsData {
  const today = localDate();
  const open = tasks.filter(isOpen).sort(compareTasks);
  const missionItems = items.filter((i) => i.kind === "mission");
  const initiativeItems = items.filter((i) => i.kind === "initiative");
  // content/meta/README.md: the home of tasks filed under `meta` (core 0.5.0).
  const metaIndex = items.find((i) => i.id === "meta/README.md");
  const slugs = new Set([...missionItems, ...initiativeItems].map(slugOf));
  if (metaIndex) slugs.add("meta");
  // A task that names no mission goes to the one its task project is about
  // (the project's `link`, when that is a mission or an initiative).
  const projectHome = new Map(projects.flatMap((p) => {
    const slug = /^(?:missions|meta\/initiatives)\/([^/]+)\/?$/.exec(p.link ?? "")?.[1];
    return slug && slugs.has(slug) ? [[p.key, slug] as const] : [];
  }));
  const named = new Map(tasks.map((t) => {
    const own = [...slugsNamedBy(t)].filter((s) => slugs.has(s));
    const home = t.project ? projectHome.get(t.project) : undefined;
    return [t.id, own.length || !home ? own : [home]];
  }));

  // Needs-you item -> mission slugs, through the task its link names.
  const flags = new Map<string, MissionFlag[]>();
  const loose: MissionFlag[] = [];
  // An investigation's own Needs-you item (id inv:<slug>) flags its card. An
  // open one maps to Draft, which the default Active switch hides, so its flag
  // also stays on Open ground (shown only under Active), where it was before.
  const invFlags = new Map<string, MissionFlag[]>();
  const invStatus = new Map(investigations.map((r) => [r.slug, MISSION_STATUS_OF_TRIAGE[r.triage.status] ?? "draft"]));
  attention.forEach((a, i) => {
    const flag: MissionFlag = { rank: i + 1, severity: a.severity, title: a.title, href: a.href };
    const inv = a.id.startsWith("inv:") ? a.id.slice(4) : null;
    if (inv && invStatus.has(inv)) {
      invFlags.set(inv, [...(invFlags.get(inv) ?? []), flag]);
      if (invStatus.get(inv) !== "active") loose.push(flag);
      return;
    }
    const taskId = /[?&]task=(T-\d+)/.exec(a.href)?.[1];
    const homes = taskId ? (named.get(taskId) ?? []) : [];
    for (const s of homes) flags.set(s, [...(flags.get(s) ?? []), flag]);
    if (!homes.length) loose.push(flag);
  });

  const card = (i: Item, kind: MissionCard["kind"], slug = slugOf(i)): MissionCard => {
    const mine = open.filter((t) => named.get(t.id)?.includes(slug));
    const project = (i as Item & { project?: string }).project;
    return {
      id: i.id,
      kind,
      slug,
      title: kind === "meta" ? "Dodd itself" : displayTitle(i).replace(/^(Mission|Initiative):\s*/i, ""),
      href: `/library?item=${encodeURIComponent(i.id)}`,
      // The meta index has no lifecycle; it is always there.
      status: kind === "meta" ? "active" : (i.status ?? "draft"),
      ...(project ? { project } : {}),
      mtime: i.mtime,
      tasks: mine.map((t) => taskView(t, today)),
      next: mine[0]?.title ?? null,
      flags: flags.get(slug) ?? [],
      recent: Date.now() - i.mtime < WEEK_MS,
    };
  };
  const missions = missionItems.map((i) => card(i, "mission"));
  const initiatives = [...(metaIndex ? [card(metaIndex, "meta", "meta")] : []), ...initiativeItems.map((i) => card(i, "initiative"))];

  // Investigations keep their files and triage; only the status word they show
  // here is the mission lifecycle's (open -> draft, active, resolved -> complete).
  const investigationCards = investigations.map((r): MissionCard => ({
    id: r.id,
    kind: "investigation",
    slug: r.slug,
    title: displayTitle({ title: r.title, slug: r.slug }).replace(/^Investigation:\s*/i, ""),
    href: investigationHref(r.slug),
    status: invStatus.get(r.slug) ?? "draft",
    mtime: r.mtime,
    tasks: [],
    next: null,
    flags: invFlags.get(r.slug) ?? [],
    recent: Date.now() - r.mtime < WEEK_MS,
  }));

  const unowned = open.filter((t) => !named.get(t.id)?.length);
  return {
    missions,
    initiatives,
    investigations: investigationCards,
    openGround: {
      flags: loose,
      tasks: unowned.slice(0, OPEN_GROUND_TASKS).map((t) => taskView(t, today)),
      moreTasks: Math.max(0, unowned.length - OPEN_GROUND_TASKS),
    },
  };
}
