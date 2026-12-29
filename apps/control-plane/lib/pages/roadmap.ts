// The loader of one roadmap's page. It only reads: pull request states come from the two caches (@dodd/roadmaps/pr-states), and opening
// the page asks nothing outside. A stream that can't be read is named in its place and the others stand; only what isn't there is "no
// roadmap". Pinned by scripts/roadmap-page.selftest.ts, scripts/page-reads.selftest.ts and e2e/specs/39-roadmap-page.spec.mjs.

import "server-only";

import fs from "node:fs";
import path from "node:path";
import { tasksSharingKey } from "@dodd/roadmaps";
import type { ResolvedRoadmap, ResolvedRoadmapItem, ResolvedRoadmapStream, RoadmapCustomSection } from "@dodd/roadmaps/types";
import { CONTENT_ROOT, STATE_ROOT } from "@/lib/config";
import { readMission } from "@/lib/data/missions";
import { codeOf, toRepair, unreadWords, withoutPath } from "@/lib/data/read-error";
import { withoutContent } from "@/lib/format/invalid-file";
import { loadRoadmap, loadRoadmaps } from "@/lib/data/roadmaps";
import { taskStore, workspaceToday } from "@/lib/data/tasks";
import { renderMarkdown } from "@/lib/markdown";
import { missionSlugOf } from "@/lib/mission-checkpoints";
import { prSummary, PR_URL_RE, withPrStates } from "@/lib/roadmap-pr";
import { ago } from "@/lib/format/display";
import { wordsOf } from "@/lib/roadmap-words";
import { streamAnchor, phaseAnchor, type Section, type Step, type Stream } from "@/lib/roadmap-view";
import type { PageError } from "./page-view";
import { recordLoader } from "./record-view";

export interface RoadmapPageView {
  slug: string;
  /** The roadmap's own file can't be read. */
  damaged?: true;
  title: string;
  project?: string;
  status: string;
  updated?: string;
  /** Active, and nothing of it, its streams or its tasks has moved for long: the last day something did. */
  stalledSince?: string;
  summary?: string;
  sections: Section[];
  streams: Stream[];
  /** The one mission that each of its streams names, said once: then none of them says it. */
  mission?: Stream["mission"];
  /** Steps whose status disagrees with their task. */
  drift: number;
  /** Done steps without proof, while the roadmap is not finished or put away. */
  unproven: number;
  done: number;
  total: number;
  pct: number;
  /** The day the steps are late against, in the workspace's zone. */
  today: string;
  /** How old the pull request states are, in words; absent where the roadmap links none. */
  prLine?: string;
}

/** A link to follow: only what can't run a script. */
const safeHref = (raw: string) => {
  const clean = raw.replace(/[\u0000-\u001f\u007f\s]+/g, "");
  return /^https?:\/\//i.test(clean) || clean.startsWith("/") ? raw.trim() : null;
};
const shortLink = (u: string) => u.replace(/^https?:\/\/(www\.)?/, "").replace(/^github\.com\//, "");

const reasonOf = (text: string) => withoutPath(text.split("\n")[0]!.split(STATE_ROOT).join("").split(CONTENT_ROOT).join("content"));

/** Why a section's file can't be read, and what to do about it. */
const sectionError = (raw: string) =>
  raw.startsWith("Section path escapes roadmap folder") ? "its path leads out of the roadmap's folder. Correct the path." : `${reasonOf(raw)}. Check the file.`;

const sectionsOf = (sections: readonly RoadmapCustomSection[], owner: string): Section[] => sections.map((s) => ({
  id: `${owner}-${s.id}`, title: s.title, file: s.file, open: s.open,
  html: s.error || !s.markdown ? null : renderMarkdown(s.markdown),
  ...(s.error ? { error: sectionError(s.error) } : {}),
}));

const broke = (raw: string) => {
  const { advice, reason } = unreadWords(raw);
  return { error: reason, advice };
};

/** The tasks that share the key a step names; empty when they don't. */
type Sharing = (ref: string) => string[];

/** `asksForProof`: a finished or archived roadmap is history, its steps are not asked for proof any more. */
function stepOf(stream: string, it: ResolvedRoadmapItem, broken: ReadonlyMap<string, string>, sharing: Sharing, asksForProof: boolean): Step {
  const id = it.id ?? it.step;
  const prs: Step["prs"] = [];
  const links: Step["links"] = [];
  const files: string[] = [];
  for (const raw of it.links ?? []) {
    const href = safeHref(raw);
    const pr = PR_URL_RE.exec(raw);
    if (pr) {
      const known = it.linkStates?.[raw];
      prs.push({ href: raw.trim(), number: Number(pr[2]), ...(known ? { state: known.state, draft: known.draft, checkedAt: known.checkedAt } : {}) });
    } else if (href) links.push({ href, label: shortLink(href) });
    else if (!/^\s*[a-z][a-z0-9+.-]*:/i.test(raw)) files.push(raw.trim()); // a file of the workspace: nothing to follow from here
  }
  const same = it.task && !it.linkedTask ? sharing(it.task) : [];
  const task = it.linkedTask
    ? { id: it.linkedTask.id, key: it.linkedTask.key, ...(broken.has(it.linkedTask.id) ? { lost: broken.get(it.linkedTask.id)! } : {}) }
    : it.task ? { id: it.task, lost: same.length ? `${same.length} tasks have this key (${same.join(", ")}).` : broken.size ? "Not found, and some task files can't be read." : "There is no such task." } : undefined;
  const due = it.linkedTask?.due ?? it.due;
  return {
    tie: id ? `${stream}:${id}` : null,
    title: wordsOf(it.title),
    status: it.effectiveStatus,
    ...(task ? { task } : {}),
    owner: it.owner,
    ...(due ? { due } : {}),
    ready: !!it.ready,
    note: it.note && wordsOf(it.note),
    drift: it.drift,
    unproven: asksForProof && !!it.unproven,
    waitsOn: (it.blockers ?? []).filter((b) => !b.resolved).map((b) => `${b.title ? wordsOf(b.title) : b.ref}${b.reason ? ` (${b.reason})` : ""}`),
    prs,
    links,
    files,
  };
}

/** "Phase 2 · Retries"; a phase that is named by a word keeps its title alone. */
const phaseTitle = (id: string, title: string) => (/^\d+(\.\d+)*$/.test(id) && !/^phase\b/i.test(title) ? `Phase ${id} · ${title}` : title);

function streamOf(s: ResolvedRoadmapStream, broken: ReadonlyMap<string, string>, sharing: Sharing, asksForProof: boolean, errors: ReadonlyMap<string, string>): Stream {
  const slug = missionSlugOf(s.mission);
  const mission = slug ? readMission(slug) : null;
  return {
    id: s.id,
    anchor: streamAnchor(s.id),
    title: wordsOf(s.title),
    ...(s.error ? broke(errors.get(s.id) ?? "Its file can't be read.") : {}),
    // A mission whose file can't be read is still named: the link leads to what is known of it.
    ...(slug && mission ? { mission: { title: "unread" in mission ? slug : mission.title, href: `/missions?mission=${encodeURIComponent(slug)}` } } : {}),
    summary: s.summary && wordsOf(s.summary),
    next: s.next.length ? renderMarkdown(`## Next\n\n${s.next.map((n, i) => `${i + 1}. ${n.replace(/\s+/g, " ")}`).join("\n")}`) : null,
    sections: sectionsOf(s.sections, s.id),
    phases: s.phases.map((p) => ({
      anchor: phaseAnchor(s.id, p.id),
      title: s.phases.length > 1 || p.title !== s.title ? phaseTitle(p.id, wordsOf(p.title)) : "",
      steps: p.items.map((it) => stepOf(s.id, it, broken, sharing, asksForProof)),
    })),
    done: s.counts.done,
    total: s.counts.total,
    ...(s.stale && s.updated ? { stale: s.updated } : {}),
  };
}

/** A failure of the whole reading: the file or folder as the workspace names it, never a path of this computer. */
function unreadable(slug: string, err: unknown): Error {
  const at = (err as NodeJS.ErrnoException).path ?? "";
  const place = ([[CONTENT_ROOT, "content"], [STATE_ROOT, ".dodd"]] as const).flatMap(([root, name]) => {
    const rel = at ? path.relative(root, at).replace(/\\/g, "/") : "..";
    return rel.startsWith("..") || path.isAbsolute(rel) ? [] : [rel ? `${name}/${rel}` : name];
  })[0] ?? `content/roadmaps/${slug}`;
  return new Error(`${place} can't be read: ${withoutContent(reasonOf((err as Error).message)).replace(/\.$/, "")}. Check it, then retry.`);
}

/** `loadRoadmap` says null both for a folder that isn't there and for one that may not be looked into. */
function read(slug: string): ResolvedRoadmap | null {
  const found = loadRoadmap(slug);
  if (found || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,120}$/.test(slug)) return found;
  try {
    fs.statSync(path.join(CONTENT_ROOT, "roadmaps", slug));
    return null;
  } catch (err) {
    if (codeOf(err) === "ENOENT" || codeOf(err) === "ENOTDIR") return null;
    throw new Error(`content/roadmaps/${slug} can't be read: ${reasonOf((err as Error).message)}. Check the folder, then retry.`);
  }
}

export const loadRoadmapPage = recordLoader<RoadmapPageView>("Roadmap", async (slug) => {
  try {
    return pageOf(slug);
  } catch (err) {
    throw unreadable(slug, err);
  }
});

function pageOf(slug: string) {
  const loaded = read(slug);
  if (!loaded) return null;
  const { roadmap, prs } = withPrStates(STATE_ROOT, loaded);
  const partial: PageError[] = [];
  if (roadmap.error) partial.push({ name: `content/roadmaps/${slug}/roadmap.yaml`, reason: toRepair(roadmap.error) });
  // The list's read names a broken stream without a path of this computer.
  const errors = new Map(roadmap.streams.some((s) => s.error) ? loadRoadmaps().find((r) => r.slug === slug)?.streamErrors?.map((e) => [e.stream, e.reason]) : []);
  const tasks = taskStore().list();
  const broken = new Map(tasks.flatMap((t) => (t.broken ? [[t.id, "Its file can't be read."] as const] : [])));
  const sharing: Sharing = (ref) => tasksSharingKey(tasks, ref);
  const asksForProof = roadmap.status !== "complete" && roadmap.status !== "archived";
  const streams = roadmap.streams.map((s) => streamOf(s, broken, sharing, asksForProof, errors));
  const first = streams[0]?.mission;
  const mission = streams.length > 1 && streams.every((s) => s.mission && s.mission.href === first?.href) ? first : undefined;
  return {
    partial,
    slug,
    ...(roadmap.error ? { damaged: true as const } : {}),
    title: roadmap.title,
    ...(roadmap.project ? { project: roadmap.project } : {}),
    status: roadmap.status,
    updated: roadmap.updated,
    ...(roadmap.stalledSince ? { stalledSince: roadmap.stalledSince } : {}),
    summary: roadmap.summary && wordsOf(roadmap.summary),
    sections: sectionsOf(roadmap.sections, "roadmap"),
    streams: mission ? streams.map((s) => ({ ...s, mission: undefined })) : streams,
    ...(mission ? { mission } : {}),
    drift: roadmap.driftCount,
    unproven: asksForProof ? roadmap.unprovenCount : 0,
    done: roadmap.counts.done,
    total: roadmap.counts.total,
    pct: roadmap.counts.pct,
    today: workspaceToday(),
    ...(prs.total ? { prLine: prSummary(prs, ago) } : {}),
  };
}
