// The snapshot brief: where things stand, in about 600 tokens, for a Claude
// session to read first instead of scanning the workspace. Built from whatever
// the caller could load; a source it could not load is named as unknown rather
// than left out, so the brief never reads as "all clear" over missing data.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { lineValueAfterKey } from "@dodd/core-lib/linear-text";
import type { Decision } from "./decisions.ts";
import { countsOf, isRoundOpen, type Round } from "./round-model.ts";
import type { Task } from "./schema.ts";
import { categoryOfTask, compareTasks, isOpen, localDate } from "./derive.ts";
import { projectCounts, selectOpenQuestions, selectScope, type ProjectKeyOf, type WorkScope } from "./selectors.ts";

/** The whole brief an agent receives, in characters (about 750 tokens): the sections, optional summary lines and the footer. */
export const BRIEF_MAX_CHARS = 3000;
/** At most this many optional summary lines (roadmaps, a pack's own), each at most BRIEF_EXTRA_LINE_MAX characters. */
export const BRIEF_EXTRAS_MAX = 4;
export const BRIEF_EXTRA_LINE_MAX = 160;

export interface BriefJob {
  name: string;
  enabled: boolean;
  /** Failed runs in a row. */
  failing: number;
  late: boolean;
  lastStatus: string | null;
}

export interface BriefMission {
  slug: string;
  title: string;
  mtime: number;
}

/** What a session left to do next (its presence note's or its saved log's `next`, brief-next.ts). */
export interface BriefNextAction {
  /** The first 8 characters of the session id. */
  session: string;
  /** When every task of its session was closed, in milliseconds. */
  closed?: number;
  /** The log that names it, for one that isn't a note. */
  path?: string;
  /** The whole id: two Codex sessions of the same minute share the first 8 characters. */
  id?: string;
  /** When the session wrote it down, in milliseconds. */
  at?: number;
  harness?: string;
  /** The task the session said it was on. */
  task?: string;
  next: string;
  /** When the session was last seen ("4 min ago"), or the day and path of its log. */
  seen: string;
}

/** A round of questions that waits for the user. */
export interface BriefRound {
  id: string;
  title: string;
  /** Of `total` questions, withdrawn ones left out. */
  answered: number;
  total: number;
}

/** The open ones of these rounds. Only what was sent counts as answered: what is typed is the user's alone until then. */
export const briefRounds = (rounds: readonly Round[]): BriefRound[] =>
  rounds.filter(isRoundOpen).map((r) => {
    const { sent, total } = countsOf(r.questions, {});
    return { id: r.id, title: r.title, answered: sent, total };
  });

export interface BriefInput {
  now?: Date;
  tasks: Task[];
  /** Open questions. */
  decisions: Decision[];
  /** Open rounds of questions (briefRounds). */
  rounds?: readonly BriefRound[];
  missions: BriefMission[];
  /** null: job health could not be read (the dashboard could not be reached). */
  jobs: BriefJob[] | null;
  paused: boolean | null;
  /** null: not checked. */
  untracked: { count: number; labels: string[] } | null;
  /** Needs you rows, most urgent first; null when only the dashboard can compute them. */
  needsYou: { title: string; reason: string }[] | null;
  /** Sources that could not be read, so the brief says unknown instead of nothing. With "decisions", `decisions`
   *  holds the ones that could be read, and with "rounds" `rounds` does. */
  unread?: ("tasks" | "decisions" | "rounds" | "missions")[];
  /** What Needs you could not consult, by name ("jobs", "questions"): it is then never "Nothing.". */
  notChecked?: readonly string[];
  /** The files-only result cannot inspect dashboard sources. */
  dashboardUnavailable?: boolean;
  /** Next actions sessions left behind; sessions without one are not listed. null or absent: none known. */
  nextActions?: BriefNextAction[];
  /** Optional one-line summaries (roadmaps, a pack's own), counted in the budget and never cut for the sections. */
  extras?: string[];
  /** Character budget for the whole brief; BRIEF_MAX_CHARS when unset. */
  maxChars?: number;
  /** Where the brief came from, for its last line. */
  source: string;
  /** A stored project label -> the project it counts under (settings.ts projectResolver); labels as stored when absent. */
  projectOf?: ProjectKeyOf;
}

function clip(s: string, n = 90): string {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
}

function taskLine(t: Task, title = 70): string {
  const bits = [t.owner === "ai" ? "ai" : null, t.priority, t.due ? `due ${t.due}` : null, t.project].filter(Boolean);
  return `- ${t.id} ${clip(t.title, title)}${bits.length ? ` (${bits.join(", ")})` : ""}`;
}

/** Active missions (content/missions/<slug>/README.md, status: active), most recently touched first. */
export function activeMissions(contentDir: string): BriefMission[] {
  const out: BriefMission[] = [];
  const root = join(contentDir, "missions");
  if (!existsSync(root)) return out;
  for (const e of readdirSync(root, { withFileTypes: true })) {
    if (!e.isDirectory() || e.name.startsWith("_")) continue;
    const readme = join(root, e.name, "README.md");
    if (!existsSync(readme)) continue;
    const head = readFileSync(readme, "utf8").slice(0, 1500);
    if ((head.match(/^status:\s*["']?([\w-]+)/m)?.[1] ?? "") !== "active") continue;
    const title = lineValueAfterKey(head, "title", true) ?? head.match(/^#\s+(.+)$/m)?.[1] ?? e.name;
    out.push({ slug: e.name, title, mtime: statSync(readme).mtimeMs });
  }
  return out.sort((a, b) => b.mtime - a.mtime);
}

/** How much each section may show. The first level that fits the budget wins, so a quiet day keeps every row and a busy day gives each section a share. */
interface Caps {
  /** Rows per task group: overdue, due today, in progress, planned, ready for an agent. 0 shows the count only. */
  groups: [number, number, number, number, number];
  title: number;
  decisions: number;
  /** Rounds of questions with a line of their own; the others share one short line, so that every round is named at every size. */
  rounds: number;
  /** Rows under "Next actions"; 0 shows the count only. */
  nextRows: number;
  /** Projects named in the "Open by project" line; 0 leaves the line out. */
  projects: number;
  others: number;
  jobs: number;
  labels: number;
  missions: number;
}

const LEVELS: Caps[] = [
  { groups: [4, 4, 4, 3, 3], title: 70, decisions: 3, rounds: 3, nextRows: 3, projects: 5, others: 5, jobs: 6, labels: 3, missions: 5 },
  { groups: [3, 3, 3, 2, 2], title: 60, decisions: 2, rounds: 2, nextRows: 2, projects: 4, others: 3, jobs: 4, labels: 3, missions: 4 },
  { groups: [2, 2, 2, 1, 1], title: 50, decisions: 1, rounds: 1, nextRows: 1, projects: 3, others: 2, jobs: 3, labels: 2, missions: 3 },
  { groups: [1, 1, 1, 0, 0], title: 40, decisions: 1, rounds: 1, nextRows: 1, projects: 0, others: 1, jobs: 2, labels: 1, missions: 2 },
  { groups: [0, 0, 0, 0, 0], title: 30, decisions: 0, rounds: 0, nextRows: 0, projects: 0, others: 0, jobs: 0, labels: 0, missions: 0 },
];

function renderBody(input: BriefInput, c: Caps): string {
  const now = input.now ?? new Date();
  const today = localDate(now);
  const unread = new Set(input.unread ?? []);
  // Every number below is a shared scope (selectors.ts): the group's count is the count of the records
  // /tasks?scope=<id> and task_list scope=<id> list. A task in two scopes counts in both; its row shows once.
  const open = input.tasks.filter(isOpen).sort(compareTasks);
  const scoped = (scope: WorkScope) => selectScope(open, scope, today);
  const overdue = scoped("overdue");
  const dueToday = scoped("due-today");
  const doing = scoped("in-progress");
  const planned = scoped("planned");
  const ready = scoped("ready");
  const waiting = scoped("waiting");
  const blocked = scoped("blocked");
  const questions = selectOpenQuestions(input.decisions);
  // A task planned today that is waiting or blocked is not work you can do now, so it does not hide "Up next".
  const plannedWork = planned.filter((t) => ["open", "active"].includes(categoryOfTask(t)));
  const nothingActive = !overdue.length && !dueToday.length && !doing.length && !plannedWork.length;

  const L: string[] = [`# Dodd brief, ${today}`, ""];
  if (unread.has("tasks")) L.push("## Today", "Tasks unknown: they could not be read.");
  else {
    L.push(`## Today (${open.length} open task${open.length === 1 ? "" : "s"})`);
    // Always, at every size: what such a task was due is unknown, so the counts below may miss it.
    const broken = open.filter((t) => t.broken);
    if (broken.length) L.push(`Broken task files: ${broken.length} (${broken.slice(0, 3).map((t) => t.id).join(", ")}${broken.length > 3 ? ", …" : ""}). Repair them by hand; the counts below may miss them.`);
    const listed = new Set<string>();
    const group = (label: string, ts: Task[], max: number) => {
      if (!ts.length) return;
      if (max === 0) {
        L.push(`${label}: ${ts.length}`);
        return;
      }
      const fresh = ts.filter((t) => !listed.has(t.id));
      const above = ts.length - fresh.length;
      L.push(`${label}: ${ts.length}${above ? ` (${above} listed above)` : ""}`);
      for (const t of fresh.slice(0, max)) {
        listed.add(t.id);
        L.push(taskLine(t, c.title));
      }
      if (fresh.length > max) L.push(`- and ${fresh.length - max} more`);
    };
    group("Overdue", overdue, c.groups[0]);
    group("Due today", dueToday, c.groups[1]);
    group("In progress", doing, c.groups[2]);
    group("Planned for today", planned, c.groups[3]);
    group("Ready for an agent", ready, c.groups[4]);
    const stuck = [
      waiting.length ? `Waiting: ${waiting.length} (${waiting.slice(0, 3).map((t) => t.id).join(", ")})` : "",
      blocked.length ? `Blocked: ${blocked.length} (${blocked.slice(0, 3).map((t) => t.id).join(", ")})` : "",
    ].filter(Boolean);
    if (stuck.length) L.push(stuck.join("; "));
    if (c.projects > 0) {
      const byProject = projectCounts(open, "open", today, input.projectOf);
      if (byProject.length > 1) {
        // Tasks with no project are their own row, never merged with a project that happens to be called "none".
        const shown = byProject.slice(0, c.projects).map((p) => (p.project === null ? `(no project) ${p.count}` : `${clip(p.project, 20)} ${p.count}`));
        L.push(`Open by project: ${shown.join(", ")}${byProject.length > c.projects ? `, and ${byProject.length - c.projects} more` : ""}`);
      }
    }
    if (nothingActive) {
      const next = open.filter((t) => categoryOfTask(t) === "open" && !t.broken).slice(0, Math.max(1, Math.min(3, c.groups[0])));
      L.push(next.length ? "Nothing due or in progress. Up next:" : broken.length ? "Nothing else open." : "Nothing open.");
      for (const t of next) L.push(taskLine(t, c.title));
    }
  }

  const nexts = input.nextActions ?? [];
  if (nexts.length) {
    L.push("", `## Next actions (${nexts.length})`);
    if (c.nextRows === 0) L.push("Sessions left next actions: presence_list and the newest handoffs name them.");
    for (const n of nexts.slice(0, c.nextRows)) {
      L.push(`- ${n.task ? `${n.task} ` : ""}${clip(n.next, c.title + (n.path ? 10 : 40))} (${[n.path ? "" : `session ${n.session}`, n.harness === "claude-code" ? "" : n.harness, n.seen].filter(Boolean).join(", ")})`);
    }
    if (nexts.length > c.nextRows && c.nextRows > 0) L.push(`- and ${nexts.length - c.nextRows} more (presence_list, the newest handoffs)`);
  }

  L.push("", "## Needs you");
  const short = unread.has("decisions");
  if (short && !questions.length) L.push("Questions waiting for an answer: unknown (they could not be read).");
  else if (questions.length) {
    L.push(`Questions waiting for an answer: ${short ? `at least ${questions.length} (not all could be read)` : questions.length}`);
    for (const q of questions.slice(0, c.decisions)) {
      L.push(`- ${q.id} ${clip(q.question, c.title)} [${clip(q.options.join(" / "), 150)}]`);
    }
  }
  const rounds = input.rounds ?? [], roundsShort = unread.has("rounds");
  if (roundsShort && !rounds.length) L.push("Rounds of questions: unknown (they could not be read).");
  else if (rounds.length) {
    L.push(`Rounds of questions: ${roundsShort ? `at least ${rounds.length} (not all could be read)` : rounds.length}`);
    for (const r of rounds.slice(0, c.rounds)) L.push(`- ${r.id} ${clip(r.title, c.title)} (${r.answered} of ${r.total} answered)`);
    const others = rounds.slice(c.rounds).map((r) => `${r.id} (${r.answered} of ${r.total})`).join(", ");
    if (others) L.push(`- ${c.rounds ? "also: " : ""}${others}`);
  }
  if (input.needsYou === null) L.push("Other items: unknown (only the dashboard computes them).");
  else {
    const others = input.needsYou.filter((n) => !questions.some((q) => q.question === n.title));
    if (c.others === 0 && others.length) L.push(`Other items: ${others.length}`);
    else {
      for (const n of others.slice(0, c.others)) L.push(`- ${clip(n.title, 50)}: ${clip(n.reason, 60)}`);
      if (others.length > c.others) L.push(`- and ${others.length - c.others} more`);
    }
    if (!others.length && !questions.length && !short && !rounds.length && !roundsShort && !input.notChecked?.length) L.push("Nothing.");
  }
  if (input.notChecked?.length) L.push(`Not checked: ${clip(input.notChecked.join(", "), 400)}.`);

  L.push("", "## Jobs");
  if (input.jobs === null) L.push(input.dashboardUnavailable
    ? "Health unknown: the dashboard could not be reached."
    : "Health unknown: job data could not be read.");
  else {
    if (input.paused) L.push("Jobs scheduled here are PAUSED (other schedulers are not).");
    const on = input.jobs.filter((j) => j.enabled);
    const failing = on.filter((j) => j.failing > 0);
    const late = on.filter((j) => j.late && j.failing === 0);
    L.push(`${on.length} switched on${failing.length || late.length ? "" : ", all healthy"}.`);
    const rows = [
      ...failing.map((j) => `- ${j.name}: failed ${j.failing} run${j.failing === 1 ? "" : "s"} in a row`),
      ...late.map((j) => `- ${j.name}: late`),
    ];
    if (c.jobs === 0 && rows.length) L.push(`${failing.length} failing, ${late.length} late.`);
    else {
      L.push(...rows.slice(0, c.jobs));
      if (rows.length > c.jobs) L.push(`- and ${rows.length - c.jobs} more (${failing.length} failing, ${late.length} late)`);
    }
  }

  L.push("", "## Sessions");
  if (input.untracked === null) L.push(input.dashboardUnavailable
    ? "Unknown: the dashboard could not be reached, so untracked sessions were not checked."
    : "Unknown: untracked sessions could not be read.");
  else if (input.untracked.count) {
    const labels = input.untracked.labels.slice(0, c.labels).map((l) => clip(l, 40)).join("; ");
    L.push(`${input.untracked.count} untracked this week (no task or session log)${labels ? `: ${labels}` : ""}`);
  } else L.push("Every session this week belongs to a task or a mission log.");

  if (unread.has("missions")) L.push("", "## Active missions", "Unknown: missions could not be read.");
  else {
    L.push("", `## Active missions (${input.missions.length})`);
    for (const m of input.missions.slice(0, c.missions)) L.push(`- ${clip(m.title, 80)} [${m.slug}]`);
    if (input.missions.length > c.missions && c.missions > 0) L.push(`- and ${input.missions.length - c.missions} more`);
  }
  return L.join("\n");
}

/**
 * The brief, within `maxChars` (BRIEF_MAX_CHARS by default) counting everything:
 * optional summary lines (`extras`) and the footer come first and are never
 * cut; the sections then use the first level that fits, so no section is
 * pushed out by a long task list. The text is never truncated mid-line.
 */
export function buildBrief(input: BriefInput): string {
  const max = Math.max(0, Math.min(BRIEF_MAX_CHARS, Math.floor(input.maxChars ?? BRIEF_MAX_CHARS)));
  const extras = (input.extras ?? []).filter(Boolean).slice(0, BRIEF_EXTRAS_MAX).map((e) => clip(e, BRIEF_EXTRA_LINE_MAX));
  const footer = `(${clip(input.source, 400)}; task_get, decision_get and activity_list for details)`;
  if (footer.length > max) return max > 0 ? "…" : "";
  while (extras.length && extras.join("\n").length + footer.length + 1 > max) extras.pop();
  const tail = [...extras, footer].join("\n");
  const room = max - tail.length - 2;
  let body = "";
  for (const level of LEVELS) {
    body = renderBody(input, level);
    if (body.length <= room) return `${body}\n\n${tail}`;
  }
  // Even the counts-only level is too long (a tiny budget): cut whole lines from the end of the least urgent sections.
  const lines = body.split("\n");
  while (lines.length && lines.join("\n").trimEnd().length > room - 2) lines.pop();
  return lines.length ? `${lines.join("\n").trimEnd()}\n…\n\n${tail}` : tail;
}
