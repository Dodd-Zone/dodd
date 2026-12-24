// Checkpoints of a mission: a checkpoint is a step of a roadmap stream whose `mission` names the mission. Nothing is stored for them.
// A stream with no `mission` belongs to its roadmap's one mission, when the roadmap names exactly one.
// Pure; pinned by scripts/missions.selftest.ts.

import type { ResolvedRoadmap, RoadmapItemStatus } from "@dodd/roadmaps/types";

export interface Checkpoint {
  id: string;
  /** As Ties.steps keys it (lib/ties.ts): "<roadmap>/<stream>:<step>". */
  tie?: string;
  title: string;
  status: RoadmapItemStatus;
  /** Waited on something, and everything it waited on is now closed. */
  ready: boolean;
  /** Its status disagrees with its task, in words. */
  drift?: string;
  task?: { id: string; key?: string };
  /** Of an open step without a task: with one, the task says it. */
  owner?: "me" | "ai";
  /** Of an open step: the day of its task, else its own. */
  due?: string;
  /** What it waits on that isn't closed yet, each by its title, or as it is written with why it leads nowhere. */
  waitsOn: string[];
}
/** The checkpoints in one stream of a roadmap. */
export interface MissionStream {
  roadmap: string;
  roadmapTitle: string;
  id: string;
  title: string;
  steps: Checkpoint[];
}

/** `content/missions/<slug>/README.md`, `missions/<slug>` and a bare slug all name <slug>. */
export function missionSlugOf(ref: string | undefined): string | null {
  if (!ref) return null;
  const clean = ref.replace(/\\/g, "/").replace(/^\/+/, "");
  const m = /(?:^|\/)missions\/([^/]+)/.exec(clean);
  if (m) return m[1];
  return /^[^/]+$/.test(clean) ? clean : null;
}

/** By mission, its streams in the order of the roadmaps. What can't be read has no steps here; the reader names it. */
export function streamsByMission(roadmaps: readonly ResolvedRoadmap[]): Map<string, MissionStream[]> {
  const out = new Map<string, MissionStream[]>();
  for (const r of roadmaps) {
    const named = [...new Set(r.missions.map(missionSlugOf).filter(Boolean))];
    for (const s of r.streams) {
      const slug = missionSlugOf(s.mission) ?? (named.length === 1 ? named[0] : null);
      const steps = s.phases.flatMap((p) => p.items.map((it, i): Checkpoint => ({
        id: `${p.id}:${it.id ?? it.step ?? i}`, ...((it.id ?? it.step) ? { tie: `${r.slug}/${s.id}:${it.id ?? it.step}` } : {}), title: it.title, status: it.effectiveStatus, ready: !!it.ready, drift: it.drift,
        task: it.linkedTask && { id: it.linkedTask.id, key: it.linkedTask.key },
        ...(it.linkedTask || ["done", "dropped"].includes(it.effectiveStatus) ? {} : { owner: it.owner }),
        ...(["done", "dropped"].includes(it.effectiveStatus) ? {} : { due: it.linkedTask?.due ?? it.due }),
        waitsOn: (it.blockers ?? []).filter((b) => !b.resolved).map((b) => b.title ?? (b.reason ? `${b.ref} (${b.reason})` : b.ref)),
      })));
      if (slug && steps.length) out.set(slug, [...(out.get(slug) ?? []), { roadmap: r.slug, roadmapTitle: r.title, id: s.id, title: s.title, steps }]);
    }
  }
  return out;
}

/** The numbers of a progress bar. A dropped checkpoint counts nowhere. */
/** As `progressOf`, with every open step that `held` names counted as waiting: a question holds it, whatever its file says. */
export const countsHeld = <S extends Checkpoint>(steps: readonly S[], held: (step: S) => boolean) =>
  progressOf(steps.map((s) => (s.status !== "done" && s.status !== "dropped" && held(s) ? { ...s, status: "waiting" as const } : s)));

export function progressOf(steps: readonly Checkpoint[]) {
  const is = (status: RoadmapItemStatus) => steps.filter((s) => s.status === status).length;
  return { total: steps.length - is("dropped"), done: is("done"), running: is("doing"), waiting: is("waiting"), blocked: is("blocked") };
}
