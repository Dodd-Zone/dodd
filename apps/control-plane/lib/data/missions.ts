import "server-only";

// The Missions map: every mission as a territory, with the open tasks that name
// it (a task's `project` is the mission's folder name, the way tasks were filed
// before task projects, or its `links` has [[<folder name>]]) and the Needs-you items
// that concern those tasks as numbered flags. Nothing here is new data: it is
// the task store, the mission items and the Needs-you ranking read together.
// The flag number is the item's rank on Today, so the two pages agree.
//
// What is not mapped: Needs-you items that do not name a task (jobs, lessons,
// sessions, reports) have no mission, so their flags sit on "Open ground".

import type { Task } from "@dodd/tasks";
import { compareTasks, isOpen, isOverdue, localDate, slugsNamedBy } from "@dodd/tasks/derive";
import type { Item } from "@/lib/scan";
import type { AttentionItem } from "@/lib/data/attention";
import { displayTitle } from "@/lib/format/display";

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
  /** A mission (content/missions/). */
  kind: "mission";
  slug: string;
  title: string;
  /** Where the card opens: the Library reader. */
  href: string;
  /** Frontmatter status: draft, active, complete, on-hold (or whatever the file says). */
  status: string;
  /** Frontmatter project: the task-settings project key the mission belongs to. */
  project?: string;
  mtime: number;
  /** Open tasks that name this mission, most urgent first. */
  tasks: MissionTask[];
  /** The most urgent open task's title, as the next step. */
  next: string | null;
  flags: MissionFlag[];
  /** Roadmap steps that name this mission (lib/mission-checkpoints.ts). */
  checkpoints?: { done: number; total: number };
  /** Touched in the last 7 days. */
  recent: boolean;
}

export interface MissionsData {
  missions: MissionCard[];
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
): MissionsData {
  const today = localDate();
  const open = tasks.filter(isOpen).sort(compareTasks);
  const missionItems = items.filter((i) => i.kind === "mission");
  const slugs = new Set(missionItems.map(slugOf));
  // A task that names no mission goes to the one its task project is about
  // (the project's `link`, when that is a mission).
  const projectHome = new Map(projects.flatMap((p) => {
    const slug = /^missions\/([^/]+)\/?$/.exec(p.link ?? "")?.[1];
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
  attention.forEach((a, i) => {
    const flag: MissionFlag = { rank: i + 1, severity: a.severity, title: a.title, href: a.href };
    const taskId = /[?&]task=(T-\d+)/.exec(a.href)?.[1];
    const homes = taskId ? (named.get(taskId) ?? []) : [];
    for (const s of homes) flags.set(s, [...(flags.get(s) ?? []), flag]);
    if (!homes.length) loose.push(flag);
  });

  const card = (i: Item): MissionCard => {
    const slug = slugOf(i);
    const mine = open.filter((t) => named.get(t.id)?.includes(slug));
    const project = (i as Item & { project?: string }).project;
    return {
      id: i.id,
      kind: "mission",
      slug,
      title: displayTitle(i).replace(/^Mission:\s*/i, ""),
      href: `/library?item=${encodeURIComponent(i.id)}`,
      status: i.status ?? "draft",
      ...(project ? { project } : {}),
      mtime: i.mtime,
      tasks: mine.map((t) => taskView(t, today)),
      next: mine[0]?.title ?? null,
      flags: flags.get(slug) ?? [],
      recent: Date.now() - i.mtime < WEEK_MS,
    };
  };
  const missions = missionItems.map(card);

  const unowned = open.filter((t) => !named.get(t.id)?.length);
  return {
    missions,
    openGround: {
      flags: loose,
      tasks: unowned.slice(0, OPEN_GROUND_TASKS).map((t) => taskView(t, today)),
      moreTasks: Math.max(0, unowned.length - OPEN_GROUND_TASKS),
    },
  };
}
