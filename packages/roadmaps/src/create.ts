// A new roadmap with its first streams: content/roadmaps/<slug>/ with README.md, roadmap.yaml and one file per
// stream. It is made beside its place, read back the way every page reads it, and only then moved there, so it is
// there whole or not at all, and never over something that exists.

import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { stringify as stringifyYaml } from "yaml";
import { writeFileAtomic } from "@dodd/core-lib/fs-atomic";
import { localDate } from "@dodd/core-lib/local-date";
import { loadTaskSettings, openTaskStore, projectResolver } from "@dodd/tasks";
import { readRoadmapFolder, withRoadmapLock } from "./store.ts";

export interface NewRoadmapStep {
  id: string;
  title: string;
  owner?: "me" | "ai";
  task?: string;
  note?: string;
  /** Step ids, `<stream>:<step>` or task ids. */
  depends_on?: string[];
}

export interface NewRoadmapStream {
  id: string;
  title: string;
  summary?: string;
  /** A mission folder's name. */
  mission?: string;
  phases?: { id?: string; title: string; items?: NewRoadmapStep[] }[];
}

export interface NewRoadmap {
  slug?: string;
  title: string;
  summary?: string;
  project?: string;
  streams: NewRoadmapStream[];
}

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const STEP_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;
/** Names Windows keeps for devices: no file can have them. */
const DEVICE = /^(con|prn|aux|nul|com\d|lpt\d)$/;

const line = (text: string) => text.replace(/\s+/g, " ").trim();
const refuse = (why: string) => new Error(`Nothing was written: ${why}`);

export function createRoadmap(opts: { contentDir: string; stateDir: string } & NewRoadmap): { slug: string; streams: string[]; steps: number } {
  const { contentDir, stateDir } = opts;
  const title = line(opts.title);
  if (!title) throw refuse("the roadmap needs a title.");
  const day = localDate();
  const words = title.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 60).replace(/^-|-$/g, "");
  const slug = opts.slug ?? (words ? `${day.slice(0, 7)}-${words}` : "");
  if (!slug) throw refuse("no folder name can be made from this title. Pass slug.");
  if (slug.length > 80 || !SLUG.test(slug) || DEVICE.test(slug)) throw refuse(`${slug} is no slug. Use lower-case letters, digits and hyphens, like 2026-new-website.`);
  if (!opts.streams.length) throw refuse("a roadmap starts with at least one stream.");

  let project: string | undefined;
  if (opts.project !== undefined) {
    const settings = loadTaskSettings(contentDir);
    const key = projectResolver(settings)(opts.project);
    const keys = settings.projects.map((p) => p.key);
    if (!key || !keys.includes(key)) throw refuse(`there is no project ${opts.project}. There are: ${keys.join(", ") || "none"}.`);
    project = key;
  }

  const missionsRoot = join(contentDir, "missions");
  const tasks = new Set(openTaskStore({ contentDir, stateDir }).listFromDisk().map((t) => t.id));
  const now = new Date().toISOString();
  const streamIds = new Set<string>();
  let steps = 0;
  const streams = opts.streams.map((s) => {
    if (s.id.length > 40 || !SLUG.test(s.id) || DEVICE.test(s.id)) throw refuse(`${s.id} is no stream id. Use lower-case letters, digits and hyphens, like backend.`);
    if (streamIds.has(s.id)) throw refuse(`two streams have the id ${s.id}.`);
    streamIds.add(s.id);
    if (!line(s.title)) throw refuse(`stream ${s.id} needs a title.`);
    if (s.mission !== undefined && !(/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(s.mission) && existsSync(join(missionsRoot, s.mission, "README.md")))) {
      let there: string[] = [];
      try {
        if (existsSync(missionsRoot)) there = readdirSync(missionsRoot).filter((m) => existsSync(join(missionsRoot, m, "README.md")));
      } catch (e) {
        throw refuse(`the missions can't be read (${(e as NodeJS.ErrnoException).code ?? "unknown error"}).`);
      }
      throw refuse(`there is no mission ${s.mission}. ${there.length ? `The latest are: ${there.sort().slice(-20).join(", ")}.` : "There is none yet."}`);
    }
    const phaseIds = new Set<string>();
    const stepIds = new Set<string>();
    const phases = (s.phases ?? []).map((p, i) => {
      const id = p.id ?? String(i + 1);
      if (!STEP_ID.test(id)) throw refuse(`${id} is no phase id (stream ${s.id}).`);
      if (phaseIds.has(id.toLowerCase())) throw refuse(`two phases of stream ${s.id} have the id ${id}.`);
      phaseIds.add(id.toLowerCase());
      if (!line(p.title)) throw refuse(`phase ${id} of stream ${s.id} needs a title.`);
      const items = (p.items ?? []).map((it) => {
        if (!STEP_ID.test(it.id)) throw refuse(`${it.id} is no step id (stream ${s.id}). Use letters, digits, dots, hyphens and underscores.`);
        if (stepIds.has(it.id.toLowerCase())) throw refuse(`two steps of stream ${s.id} have the id ${it.id}.`);
        stepIds.add(it.id.toLowerCase());
        if (!line(it.title)) throw refuse(`step ${it.id} of stream ${s.id} needs a title.`);
        if (it.task !== undefined && !tasks.has(it.task)) throw refuse(`there is no task ${it.task} (step ${it.id}).`);
        steps += 1;
        return {
          id: it.id,
          title: line(it.title),
          status: "todo",
          ...(it.owner ? { owner: it.owner } : {}),
          ...(it.task ? { task: it.task } : {}),
          ...(it.note?.trim() ? { note: it.note.trim() } : {}),
          ...(it.depends_on?.length ? { depends_on: it.depends_on } : {}),
        };
      });
      return { id, title: line(p.title), items };
    });
    return {
      stream: s.id,
      title: line(s.title),
      updated: now,
      ...(s.summary?.trim() ? { summary: s.summary.trim() } : {}),
      ...(s.mission ? { mission: s.mission } : {}),
      phases,
    };
  });

  const yaml = (value: unknown) => stringifyYaml(value, { lineWidth: 0 });
  const summary = opts.summary?.trim();
  const readme = `---\n${yaml({ type: "roadmap", title, started: day })}---\n\n# ${title}\n${summary ? `\n${summary}\n` : ""}`;
  const plan = yaml({
    schema: 1,
    title,
    ...(summary ? { summary } : {}),
    ...(project ? { project } : {}),
    streams: streams.map((s) => ({ file: `streams/${s.stream}.yaml` })),
  });

  return withRoadmapLock(stateDir, () => {
    const root = join(contentDir, "roadmaps");
    const dir = join(root, slug);
    const exists = () => refuse(`content/roadmaps/${slug} exists already.`);
    if (lstatSync(dir, { throwIfNoEntry: false })) throw exists();
    mkdirSync(root, { recursive: true });
    // Folders that start with `_` are read by nothing.
    const made = mkdtempSync(join(root, "_new-"));
    try {
      writeFileAtomic(join(made, "README.md"), readme);
      writeFileAtomic(join(made, "roadmap.yaml"), plan);
      for (const s of streams) writeFileAtomic(join(made, "streams", `${s.stream}.yaml`), yaml(s));
      const read = readRoadmapFolder(contentDir, stateDir, made, slug);
      const failed = read.error ?? read.streams.find((s) => s.error)?.error;
      if (failed) throw refuse(`it would not read back (${failed.split("\n")[0]}).`);
      for (const s of read.streams) {
        for (const it of s.phases.flatMap((p) => p.items)) {
          const bad = it.blockers?.find((b) => b.kind === "unknown" || (!b.resolved && b.reason));
          if (bad) throw refuse(`step ${it.id} of stream ${s.id} depends on ${bad.ref}, which ${bad.reason}.`);
        }
      }
      try {
        renameSync(made, dir);
      } catch (e) {
        if (lstatSync(dir, { throwIfNoEntry: false })) throw exists();
        throw refuse(`the roadmap's folder can't be made (${(e as NodeJS.ErrnoException).code ?? "unknown error"}).`);
      }
    } finally {
      rmSync(made, { recursive: true, force: true });
    }
    return { slug, streams: streams.map((s) => s.stream), steps };
  });
}
