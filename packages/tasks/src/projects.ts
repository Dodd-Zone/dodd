// What a task can be filed under, and the labels already in use. Shared by the
// dashboard (pickers on the Tasks page) and the MCP server (project_list, so a
// triage session picks a project that exists instead of inventing one).
//
// Projects are the ones in content/tasks/settings.yaml (settings.ts), each
// with a key. A project value on a task that is not one of them (free text,
// or a mission slug from before the settings existed) is still offered, as
// "used", until it is moved to a real project.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Task } from "./schema.ts";
import { loadTaskSettings, projectResolver, type LoadedSettings, type TaskSettings } from "./settings.ts";

export interface ProjectChoice {
  /** What is stored on the task: the project key, or the free text. */
  value: string;
  /** "project" (from the settings) or "used" (only on tasks). */
  group: string;
  /** The project's name; the value itself for a "used" one. */
  name: string;
  color?: string;
  /** The project's working directory (settings dir), for pickers to start in. */
  dir?: string;
  /** Open tasks filed under it, aliases included. */
  open: number;
  /** Other labels stored on tasks that count under this project (a former key or name a registered
   *  project absorbed as an alias). The Tasks filter and grouping put those tasks here. */
  labels?: string[];
}

/** Projects from the settings (in their order), then values only found on tasks. A stored label that a
 *  settings project claims (projectResolver: its key, name or an alias) is not offered on its own: its
 *  tasks count, filter and group under that project. */
export function projectChoices(contentDir: string, tasks: Task[], settings: TaskSettings & Partial<Pick<LoadedSettings, "manifestIssues" | "identityError">> = loadTaskSettings(contentDir)): ProjectChoice[] {
  const projectOf = projectResolver(settings);
  const open = new Map<string, number>();
  const labels = new Map<string, Set<string>>();
  for (const t of tasks) {
    const key = projectOf(t.project);
    if (!key) continue;
    if (t.category !== "closed") open.set(key, (open.get(key) ?? 0) + 1);
    if (t.project && t.project !== key) labels.set(key, (labels.get(key) ?? new Set()).add(t.project));
  }
  const withLabels = (value: string) => (labels.has(value) ? { labels: [...labels.get(value)!].sort() } : {});
  const out: ProjectChoice[] = settings.projects.map((p) => ({ value: p.key, group: "project", name: p.name, color: p.color, dir: p.dir, open: open.get(p.key) ?? 0, ...withLabels(p.key) }));
  const known = new Set(out.map((p) => p.value));
  const used = [...new Set(tasks.map((t) => projectOf(t.project)).filter((p): p is string => Boolean(p) && !known.has(p!)))].sort();
  for (const v of used) out.push({ value: v, group: "used", name: v, open: open.get(v) ?? 0, ...withLabels(v) });
  return out;
}

export interface LinkChoice {
  /** Content-relative folder: projects/work/<name>, missions/<slug>, meta/initiatives/<slug>. */
  value: string;
  /** work | personal | mission | initiative */
  group: string;
}

/** Folders a project can point at: content/projects/{work,personal}/<name>,
 *  and active or draft missions and meta initiatives. */
export function linkChoices(contentDir: string): LinkChoice[] {
  const out: LinkChoice[] = [];
  const root = join(contentDir, "projects");
  if (existsSync(root)) {
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith("_") || entry.name.startsWith(".") || ["work", "personal", "evidence"].includes(entry.name)) continue;
      if (existsSync(join(root, entry.name, "README.md"))) {
        out.push({ value: `projects/${entry.name}`, group: "project" });
      }
    }
  }
  for (const group of ["work", "personal"]) {
    const dir = join(contentDir, "projects", group);
    if (!existsSync(dir)) continue;
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory() && !e.name.startsWith("_") && !e.name.startsWith(".")) out.push({ value: `projects/${group}/${e.name}`, group });
    }
  }
  for (const [rel, group] of [["missions", "mission"], ["meta/initiatives", "initiative"]]) {
    const dir = join(contentDir, rel);
    if (!existsSync(dir)) continue;
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (!e.isDirectory() || e.name.startsWith("_")) continue;
      const readme = join(dir, e.name, "README.md");
      if (!existsSync(readme)) continue;
      const head = readFileSync(readme, "utf8").slice(0, 600);
      const status = head.match(/^status:\s*["']?([\w-]+)/m)?.[1] ?? "";
      if (status === "active" || status === "draft") out.push({ value: `${rel}/${e.name}`, group });
    }
  }
  return out.sort((a, b) => a.group.localeCompare(b.group) || a.value.localeCompare(b.value));
}

/** Labels already in use, most used first. */
export function labelChoices(tasks: Task[]): string[] {
  const n = new Map<string, number>();
  for (const t of tasks) for (const l of t.labels ?? []) n.set(l, (n.get(l) ?? 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([l]) => l);
}
