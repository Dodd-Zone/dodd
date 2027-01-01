import "server-only";

// What Overview shows beside the shared counts (lib/data/counts.ts): the dated work of the next days, the health of the
// workspace, and what was finished since yesterday. It only reads. A source that can't be read is named by a sentence
// without a path, and is never taken for an empty one: only a file or folder that isn't there is empty.

import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { execFile } from "@dodd/core-lib/child-process";
import { effectiveJob, isJobEnabled, isSeedRecord, jobSources, loadWorkspaceConfig, lockBusy } from "@dodd/jobs";
import type { ResolvedRoadmap } from "@dodd/roadmaps";
import { addDays, categoryOfTask, isOpen } from "@dodd/tasks/derive";
import type { LoadedSettings, Task } from "@dodd/tasks";
import { CONTENT_ROOT, ROOT, STATE_ROOT, WORKSPACE_ROOT } from "@/lib/config";
import type { PushStop } from "@/lib/content-push";
import { reuseWhileUnchanged } from "@/lib/content-watch";
import { roadmapsNow } from "@/lib/data/roadmaps";
import { contributions, shutModules } from "@/lib/data/contributions";
import { loadFeed, type Feed, type FeedQuery, type FeedRow } from "@/lib/data/feed";
import { packReleases } from "@/lib/data/install";
import { listPacks } from "@/lib/data/packs";
import { codeOf } from "@/lib/data/read-error";
import { allJobsPaused, runningService } from "@/lib/jobs";
import type { PageError } from "@/lib/pages/page-view";
import { schedulerRunning } from "@/lib/scheduler-state";
import { streamAnchor } from "@/lib/roadmap-view";
import { wordsOf } from "@/lib/roadmap-words";

export type Unread = PageError[];

// ---- Coming up

export interface ComingItem {
  id: string;
  /** YYYY-MM-DD. */
  date: string;
  /** The task's key, or the project of a step. */
  key: string | null;
  title: string;
  owner: Task["owner"] | null;
  status: { is: string; label: string };
  href: string;
}

/** Open tasks and unfinished roadmap steps from tomorrow to `until`. A step whose task is listed is that task. `projectsLost`:
 *  the settings or a project's file can't be used, so a project may not be known. `roadmapsWell`: their own files could be read, so what
 *  is missing of a roadmap is missing for something it is put together with. */
export function readComing(tasks: readonly Task[], settings: LoadedSettings, today: string, days: number, projectsLost: boolean): { items: ComingItem[]; unread: Unread; roadmapsWell: boolean } {
  const until = addDays(today, days);
  const soon = (day: string | undefined): day is string => Boolean(day && day > today && day <= until);
  const label = (id: string) => settings.statuses.find((s) => s.id === id)?.label ?? id;
  const listed = tasks.filter((t) => !t.broken && isOpen(t) && soon(t.due));
  const ids = new Set(listed.map((t) => t.id));
  const broken = tasks.filter((t) => t.broken).length;
  const { roadmaps, unread, well: roadmapsWell } = datedRoadmaps(projectsLost || broken > 0);
  if (broken) unread.push({ name: "Tasks", reason: `${broken === 1 ? "A task file" : `${broken} task files`} can't be read, so what is due may be missing.` });
  const steps = roadmaps.flatMap((r) => r.streams.flatMap((stream) => stream.phases.flatMap((p) => p.items).flatMap((step, i): ComingItem[] => {
    const is = step.effectiveStatus, task = step.linkedTask;
    if (!soon(step.due) || is === "done" || is === "dropped" || (task && ids.has(task.id))) return [];
    return [{
      id: `${r.slug}/${stream.id}:${step.id ?? step.step ?? i}`, date: step.due, key: task?.key ?? r.project ?? null, title: `Roadmap step: ${wordsOf(step.title)}`, owner: step.owner ?? task?.owner ?? null,
      status: { is, label: label(is) }, href: `/roadmaps/${encodeURIComponent(r.slug)}#${streamAnchor(stream.id)}`,
    }];
  })));
  const items = listed.map((t): ComingItem => ({
    id: t.id, date: t.due!, key: t.key ?? t.id, title: t.title, owner: t.owner, status: { is: categoryOfTask(t), label: label(t.status) }, href: `/tasks?task=${encodeURIComponent(t.id)}`,
  }));
  return { items: [...items, ...steps].sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title)), unread, roadmapsWell };
}

/** The files a roadmap is read from, with their text. A link is followed as the store does; what can't be opened is thrown. */
function textsIn(dir: string): string[] {
  return fs.readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((f) => /\.(ya?ml|json)$/i.test(f)).map((f) => fs.readFileSync(path.join(dir, f), "utf8"));
}

/** The roadmaps that write a due date down. To resolve one takes long, and few have dates, so the others are only looked
 *  through. `refused`: a task, the settings or a project can't be read, and the right to read it can come back without a new date. */
function datedRoadmaps(refused: boolean): { roadmaps: ResolvedRoadmap[]; unread: Unread; well: boolean } {
  const root = path.join(CONTENT_ROOT, "roadmaps"), unread: Unread = [];
  let folders: string[], well = true;
  try {
    folders = fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory() && !/^[_.]/.test(e.name)).map((e) => e.name);
  } catch (error) {
    well = codeOf(error) === "ENOENT";
    return { roadmaps: [], unread: well ? [] : [{ name: "Roadmaps", reason: "The roadmaps can't be read, so their dated steps are missing." }], well };
  }
  // A step shows its roadmap's project, which can come from a mission.
  const from = [root, ...["tasks", "missions", "projects"].map((d) => path.join(CONTENT_ROOT, d))].filter((d) => fs.existsSync(d));
  const now = roadmapsNow();
  const roadmaps = folders.flatMap((slug): ResolvedRoadmap[] => {
    let opened = false;
    try {
      if (!textsIn(path.join(root, slug)).some((text) => /\bdue\b/.test(text))) return [];
      opened = true;
      const read = () => now.read(slug);
      const roadmap = refused ? read() : reuseWhileUnchanged(`overview-steps:${slug}`, from, read, (r) => !r?.projectUnread, now.at); // the same right, of a mission
      if (!roadmap) return [];
      if (roadmap.error || roadmap.streams.some((s) => s.error)) {
        well = false;
        unread.push({ name: "Roadmaps", reason: `The roadmap ${slug} can't be read in full, so a dated step may be missing.` });
      }
      return ["archived", "complete"].includes(roadmap.status) ? [] : [roadmap];
    } catch {
      // It is put together with the tasks and questions it names, so its own files may be well.
      well &&= opened;
      unread.push({ name: "Roadmaps", reason: opened ? `The dated steps of the roadmap ${slug} are missing: something it uses, such as the questions, can't be read.` : `The roadmap ${slug} can't be read, so its dated steps are missing.` });
      return [];
    }
  });
  return { roadmaps, unread, well };
}

// ---- Health

export type RunDot = "ok" | "failed" | "degraded" | "running" | "skipped";
/** A job that needs a look: its last bad run of the day, or its latest run, however old, when that was a bad one. `check`: it ended well, but its result needs a look. */
export interface JobTrouble { job: string; label: string; at: string; href: string; is: "failed" | "check"; /** Its result needs a look because a tool was refused to its agent; else its report can't be read. */ refused: boolean; /** A later run ended well. */ since: boolean; /** The job doesn't count as failing now: it runs again, or was switched off. */ now?: "running" | "off" }
export interface OverviewHealth {
  /** `dots`: one for each job, its last run, or the bad one that nothing has followed. `ok` and `ended` count the runs of the last 24
   *  hours. Null: they can't be read. */
  jobs: { dots: RunDot[]; ok: number; ended: number; trouble: JobTrouble[]; /** Why no job that is on starts by itself now. */ idle: "off" | "paused" | null } | null;
  packs: { names: string[]; /** Names with the newer release. Null: the releases of a pack aren't known. */ behind: string[] | null; /** A pack or module may be missing. */ partial: boolean } | null;
  /** When the last backup finished; `none`: there is no record of one. */
  backup: { at: string } | "none" | null;
  /** The last push of the content was stopped on purpose or failed, and none went well since. */
  push: PushStop | null;
}

/** The names of two sources that the counts need too. */
export const CONFIG = "dodd.config.yaml", RUNS = "Run state";
export const configError = () => loadWorkspaceConfig(WORKSPACE_ROOT).error;

export async function readHealth(now: Date): Promise<{ health: OverviewHealth; unread: Unread }> {
  const unread: Unread = [];
  const ask = async <T>(name: string, reason: string, read: () => T | Promise<T>): Promise<T | null> => {
    try {
      return await read();
    } catch {
      unread.push({ name, reason });
      return null;
    }
  };
  const config = configError();
  const health = {
    jobs: await ask(RUNS, "The record of job runs can't be read.", () => readRuns(now)),
    packs: await ask(config ? CONFIG : "Packs", config ? "dodd.config.yaml can't be used, so the installed packs aren't known. Correct the file, then retry." : "The packs can't be read.", () => {
      if (config) throw new Error("no config");
      return readPacks(now.getTime(), unread);
    }),
    backup: await ask("Backups", "The record of backups can't be read.", readBackup),
    push: await readPushStop(),
  };
  return { health, unread };
}

const DAY_MS = 86_400_000;
function readRuns(now: Date): OverviewHealth["jobs"] {
  const service = runningService(), { store, jobs } = service, since = new Date(now.getTime() - DAY_MS).toISOString();
  const trouble: JobTrouble[] = [], dots: RunDot[] = [];
  let on = false;
  const runs = jobs.flatMap((job) => {
    const known = effectiveJob(service, job), isOn = known.managedBy === "jobs" && isJobEnabled(service, known);
    on ||= isOn;
    // Newest first. A refused run ran nothing, and a seed only marks where a new job begins.
    const real = (rows: ReturnType<typeof store.runsSince>) => rows.filter((r) => !lockBusy(r) && !isSeedRecord(r)).map((r) => {
      const dot: RunDot = r.status === "success" ? (r.degraded ? "degraded" : "ok") : r.status;
      return { dot, id: r.id, at: r.endedAt ?? r.startedAt, refused: Boolean(r.deniedTools?.length) };
    });
    const own = real(store.runsSince(job.name, since));
    // A weekly job that failed stays failed until it runs again.
    const before = isOn && own.every((r) => r.dot === "running") ? real(store.recentRuns(job.name, 20)).find((r) => r.dot !== "running") : undefined;
    const looked = before ? [before] : own;
    const bad = looked.findIndex((r) => r.dot === "failed" || r.dot === "degraded");
    let last = (own[0] ?? before)?.dot;
    if (bad >= 0) {
      const { id, at, dot, refused } = looked[bad]!, well = looked.slice(0, bad).some((r) => r.dot === "ok");
      if (!well) last = dot;
      trouble.push({ job: job.name, label: job.display?.name ?? job.name, at, is: dot === "failed" ? "failed" : "check", refused, since: well, ...(!isOn ? { now: "off" as const } : own[0]?.dot === "running" ? { now: "running" as const } : {}), href: `/system?job=${encodeURIComponent(job.name)}&run=${id}` });
    }
    if (last) dots.push(last);
    return own;
  });
  const count = (...is: RunDot[]) => runs.filter((r) => is.includes(r.dot)).length;
  trouble.sort((a, b) => Number(a.since) - Number(b.since) || Number(a.is === "check") - Number(b.is === "check") || b.at.localeCompare(a.at));
  return { dots, ok: count("ok"), ended: count("ok", "degraded", "failed"), trouble, idle: !on ? null : !schedulerRunning() ? "off" : allJobsPaused() ? "paused" : null };
}

/** Which release a pack is on is asked of git, so it is asked at most once a minute. */
let keptPacks: { at: number; key: string; read: ReturnType<typeof packReleases> } | null = null;
async function readPacks(now: number, unread: Unread): Promise<OverviewHealth["packs"]> {
  const { problems } = contributions();
  // What stands in both lists keeps a whole module from loading; the rest is about one card, rule or source.
  const damaged = problems.inbound.some((p) => problems.overview.includes(p)), shut = shutModules();
  if (damaged) unread.push({ name: "Packs", reason: "A pack or module doesn't load. System > Versions and updates says which." });
  if (shut) unread.push({ name: "Packs", reason: "The folder or file of a pack or module isn't there or can't be read, so it may be missing." });
  const packs = listPacks(), key = packs.map((p) => `${p.dir}@${p.version}`).join("|");
  if (!keptPacks || keptPacks.key !== key || Math.abs(now - keptPacks.at) > 60_000) keptPacks = { at: now, key, read: packs.length ? packReleases(jobSources(ROOT, WORKSPACE_ROOT).moduleRoots) : Promise.resolve([]) };
  const releases = await keptPacks.read.catch(() => []);
  const same = (a: string, b: string) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
  const known = packs.map((p) => ({ label: p.label, release: releases.find((r) => same(r.dir, p.dir) && r.version && !r.tagsUnread) }));
  return { names: known.map((p) => p.label), behind: known.every((p) => p.release) ? known.flatMap((p) => (p.release!.newerRelease ? [`${p.label} ${p.release!.newerRelease}`] : [])) : null, partial: damaged || shut };
}

/** The record `state-backup` keeps of its last finished backup. */
function readBackup(): OverviewHealth["backup"] {
  let text: string;
  try {
    text = fs.readFileSync(path.join(STATE_ROOT, "state-backup.json"), "utf8");
  } catch (error) {
    if (codeOf(error) === "ENOENT") return "none";
    throw error;
  }
  const { last } = JSON.parse(text) as { last?: { finishedAt?: string } | null };
  if (!last) return "none";
  if (Number.isNaN(Date.parse(last.finishedAt ?? ""))) throw new Error("no time");
  return { at: last.finishedAt! };
}

/** What commit-content.mjs wrote down when it stopped a push or one failed. A record that is missing, damaged or without a reason (one
 *  failure that can pass by itself) says nothing. A push made by hand leaves it there, but Git notes each push from this folder in the
 *  log of origin/main. The log has whole seconds only and the clock can be set back, so the record keeps the line that was on top
 *  (`seen`): a push above it came later. The times do for a record without one, or when the log has it no more. */
async function readPushStop(): Promise<PushStop | null> {
  try {
    const { at, seen, why, files, more } = JSON.parse(fs.readFileSync(path.join(STATE_ROOT, "cache", "content-push-stop.json"), "utf8")) as Record<string, unknown>;
    if (typeof at !== "string" || Number.isNaN(Date.parse(at)) || typeof why !== "string") return null;
    const log = await promisify(execFile)("git", ["reflog", "show", "--no-show-signature", "--date=unix", "--format=%H %gd %gs", "-n", "1000", "refs/remotes/origin/main"], { cwd: WORKSPACE_ROOT, timeout: 5000, windowsHide: true }).catch(() => ({ stdout: "" }));
    const lines = String(log.stdout).split("\n").filter(Boolean);
    const push = lines.findIndex((line) => line.endsWith(" update by push"));
    const known = seen === "" ? lines.length : lines.indexOf(seen as string);
    if (push >= 0 && (known >= 0 ? push < known : Number(/@\{(\d+)\}/.exec(lines[push]!)?.[1]) * 1000 > Date.parse(at))) return null;
    return { why, files: Array.isArray(files) ? files.filter((f) => typeof f === "string") : [], more: Number.isSafeInteger(more) && Number(more) > 0 ? Number(more) : 0 };
  } catch {
    return null;
  }
}

// ---- Since yesterday

export interface DoneItem { id: string; at: string; key: string | null; title: string; href: string | null }

/** Pages of 500 entries read for one day. */
const MOST_PAGES = 20;
/** What was finished in the last 24 hours, newest first: releases, tasks agents closed, roadmap steps, missions. */
export async function readDone(): Promise<{ items: DoneItem[]; unread: Unread }> {
  const query = { since: "24h", type: ["release", "task", "roadmap", "mission"], limit: 500 } as const satisfies FeedQuery;
  const rows: FeedRow[] = [], unread = new Map<string, PageError>();
  let before: string | null = null;
  for (let page = 0; page < MOST_PAGES && (page === 0 || before); page += 1) {
    const feed: Feed = await loadFeed({ ...query, type: [...query.type], before });
    rows.push(...feed.rows);
    for (const { source, reason } of feed.unread) if (!unread.has(source)) unread.set(source, { name: `${source[0]!.toUpperCase()}${source.slice(1)}`, reason });
    before = feed.next;
  }
  if (before) unread.set("more", { name: "Activity", reason: "There was more activity than this page reads, so the oldest of it is missing. Activity has all of it." });
  const seen = new Set<string>();
  const items = rows.flatMap((row): DoneItem[] => {
    const to = statusAfter(row);
    if (to === undefined) return [];
    // Newest first: what was closed and opened again is not finished.
    const record = `${row.type}:${row.href}:${row.type === "roadmap" ? row.title : row.type === "release" ? row.id : ""}`;
    if (seen.has(record)) return [];
    seen.add(record);
    const title = doneWords(row, to);
    return title ? [{ id: row.id, at: row.at, key: row.project, title, href: row.href }] : [];
  });
  return { items, unread: [...unread.values()] };
}

/** The status an entry says its record has now; null: a release, which has none; undefined: the entry is about something else. */
function statusAfter(row: FeedRow): string | null | undefined {
  if (row.type === "release") return null;
  // From one closed status to another a task stays as finished as it was, but dropped is not finished.
  if (row.event === "task.status" && !(row.change && "to" in row.change && row.change.to === "dropped")) return undefined;
  return row.change && "to" in row.change ? row.change.to : undefined;
}

function doneWords(row: FeedRow, to: string | null): string | undefined {
  if (row.type === "release") return row.title;
  if (row.type === "task") return row.who === "agent" && row.event === "task.closed" && to !== "dropped" ? `Closed ${row.title} by Agent` : undefined;
  if (row.type === "roadmap") return to === "done" ? `Completed "${wordsOf(row.title)}"` : undefined;
  return to === "complete" ? `Finished mission "${row.title}"` : undefined;
}
