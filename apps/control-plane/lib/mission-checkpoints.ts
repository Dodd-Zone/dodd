// Checkpoints of a mission (frame 0103, erratum E12): a checkpoint is a step of a
// roadmap stream whose `mission` names the mission. Nothing is stored for them;
// this reads the roadmaps the roadmap store already resolves. A stream with no
// `mission` belongs to its roadmap's one mission or initiative, when the roadmap
// names exactly one. Pure (no server-only import), so scripts/mission-inspector.selftest.ts
// can drive it.

import type { ResolvedRoadmap, RoadmapBlocker, RoadmapItemStatus } from "@dodd/roadmaps/types";
import type { MissionCard, MissionsData } from "@/lib/data/missions";

export interface Checkpoint {
  id: string;
  title: string;
  status: RoadmapItemStatus;
  /** Waited on something, and everything it waited on is now closed. */
  ready: boolean;
  owner?: "me" | "ai";
  due?: string;
  note?: string;
  drift?: string;
  task?: { id: string; key?: string; title?: string; status?: string };
  blockers: Pick<RoadmapBlocker, "ref" | "title" | "status" | "resolved" | "reason">[];
  roadmap: string;
  roadmapTitle: string;
  stream: string;
  streamTitle: string;
}

export interface CheckpointCounts {
  done: number;
  total: number;
}

/** `content/missions/<slug>/README.md`, `missions/<slug>`, `meta/initiatives/<slug>/` and a bare slug all name <slug>. */
export function missionSlugOf(ref: string | undefined): string | null {
  if (!ref) return null;
  const clean = ref.replace(/\\/g, "/").replace(/^\/+/, "");
  const m = /(?:^|\/)(?:missions|meta\/initiatives)\/([^/]+)/.exec(clean);
  if (m) return m[1];
  return /^[^/]+$/.test(clean) ? clean : null;
}

export function checkpointsBySlug(roadmaps: ResolvedRoadmap[]): Map<string, Checkpoint[]> {
  const out = new Map<string, Checkpoint[]>();
  for (const r of roadmaps) {
    if (r.error) continue;
    const named = [...new Set([...r.missions, ...r.initiatives].map(missionSlugOf).filter((s): s is string => !!s))];
    for (const s of r.streams) {
      if (s.error) continue;
      const slug = missionSlugOf(s.mission) ?? (named.length === 1 ? named[0] : null);
      if (!slug) continue;
      const list = out.get(slug) ?? [];
      for (const p of s.phases) {
        p.items.forEach((it, i) => {
          list.push({
            id: `${r.slug}:${s.id}:${p.id}:${it.id ?? it.step ?? i}`,
            title: it.title,
            status: it.effectiveStatus,
            ready: !!it.ready,
            ...(it.owner ? { owner: it.owner } : {}),
            ...(it.due ? { due: it.due } : {}),
            ...(it.note ? { note: it.note } : {}),
            ...(it.drift ? { drift: it.drift } : {}),
            ...(it.task ? { task: { id: it.linkedTask?.id ?? it.task, key: it.linkedTask?.key, title: it.linkedTask?.title, status: it.linkedTask?.status } } : {}),
            blockers: (it.blockers ?? []).map((b) => ({ ref: b.ref, title: b.title, status: b.status, resolved: b.resolved, reason: b.reason })),
            roadmap: r.slug,
            roadmapTitle: r.title,
            stream: s.id,
            streamTitle: s.title,
          });
        });
      }
      out.set(slug, list);
    }
  }
  return out;
}

export const countCheckpoints = (list: Checkpoint[] | undefined): CheckpointCounts => ({
  done: (list ?? []).filter((c) => c.status === "done").length,
  total: list?.length ?? 0,
});

/** The checkpoints still open, and what each waits on: the completion preview and the dependency path. */
export function unresolved(list: Checkpoint[]): Checkpoint[] {
  return list.filter((c) => c.status !== "done");
}

/** Open checkpoints with a blocker that has not resolved, in checkpoint order. */
export function dependencyPath(list: Checkpoint[]): Checkpoint[] {
  return list.filter((c) => c.status !== "done" && c.blockers.some((b) => !b.resolved));
}

// ---- Joining checkpoints to the missions page ----

/** Each mission and initiative card with its checkpoint count; investigations and Open ground have none. */
export function withCheckpoints(data: MissionsData, bySlug: Map<string, Checkpoint[]>): MissionsData {
  const add = (m: MissionCard): MissionCard => (m.kind === "mission" || m.kind === "initiative" ? { ...m, checkpoints: countCheckpoints(bySlug.get(m.slug)) } : m);
  return { ...data, missions: data.missions.map(add), initiatives: data.initiatives.map(add) };
}

/** What the inspector shows for `?mission=<slug>`. `card` is null when no mission or initiative has that slug. */
export interface MissionInspect {
  slug: string;
  card: MissionCard | null;
  checkpoints: Checkpoint[];
  /** Roadmaps that could not be read, so their checkpoints may be missing. */
  unreadableRoadmaps: number;
}

export function inspectMission(slug: string, data: MissionsData, bySlug: Map<string, Checkpoint[]>, unreadableRoadmaps: number): MissionInspect {
  const card = [...data.missions, ...data.initiatives].find((m) => m.slug === slug) ?? null;
  return { slug, card, checkpoints: card ? (bySlug.get(slug) ?? []) : [], unreadableRoadmaps };
}
