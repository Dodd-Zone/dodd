import "server-only";

// The reads behind GET /api/health/content (lib/health-checks.ts). The checks keep the rules of
// lib/data/content-health.ts and of knowledgeHealth(); this gives each finding a title, an address and a date.
// A source that fails takes only its own checks with it, named by a fixed sentence. It only reads.

import path from "node:path";
import { pendingGroups } from "@dodd/activation";
import { readProjectDocuments, type InvalidProjectManifest } from "@dodd/core-lib/project-identity";
import { localDate } from "@dodd/tasks/derive";
import { brokenMarkdownLinksAsync } from "../../../../ops/scripts/lib/markdown-link-check.mjs";
import { CONTENT_ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { getContentHealth } from "@/lib/data/content-health";
import { getKnowledgeHealth } from "@/lib/data/lessons";
import { getItems } from "@/lib/data/server";
import { workspaceToday } from "@/lib/data/tasks";
import { buildHealth, olderThanDays, type CheckId, type Health, type HealthItem, type HealthUnread } from "@/lib/health-checks";

/** Unread reports and waiting decisions are flagged after this many days. */
const WAITING_DAYS = 7;

type Found = Partial<Record<CheckId, HealthItem[]>>;

const item = (title: string, href: string | null, detail: string | null = null, since: string | null = null): HealthItem => ({ title, detail, href, since });
const library = (id: string) => `/library?${new URLSearchParams({ item: id })}`;
const lesson = (id: string) => `/library/lessons?${new URLSearchParams({ lesson: id })}`;
const KNOWN_ISSUES = "vault/learnings/known-issues/README.md";
const HELD: Record<string, string> = {
  "outside-root": "It is a link that leads out of its folder",
  alias: "It is a second link to another skill",
  "duplicate-key": "Two apps have the same name",
};
const linkCache = new Map<string, unknown>();

async function contentChecks(now: Date): Promise<Found & { gaps: HealthItem[]; titles: Map<string, string> }> {
  const [report, items] = await Promise.all([getContentHealth(), getItems()]);
  const titles = new Map(items.map((i) => [i.id, i.title]));
  const today = workspaceToday();
  return {
    titles,
    "reports-unread": items
      .filter((i) => i.kind === "report" && !i.reviewed && i.status !== "archived")
      .map((i) => ({ i, date: /^\d{4}-\d{2}-\d{2}/.exec(i.date ?? "")?.[0] ?? localDate(new Date(i.mtime)) }))
      .filter(({ date }) => olderThanDays(date, WAITING_DAYS, now.getTime(), today))
      .map(({ i, date }) => item(i.title, library(i.id), null, date)),
    "wiki-links": report.brokenLinks.map((b) => item(b.sourceTitle, library(b.sourceId), `[[${b.target}]] names no page`)),
    "mission-status": report.missionProblems.map((m) => item(m.title, `/missions/${encodeURIComponent(m.id.split("/")[1])}`, m.status ? `Unknown status "${m.status}"` : "No status")),
    "inbox-old": report.staleInbox.map((n) => item(n.title, `/inbox?${new URLSearchParams({ note: n.id })}`, null, n.date)),
    roadmaps: report.roadmapProblems.map((r) => item(titles.get(`roadmaps/${r.slug}/README.md`) ?? r.slug, `/roadmaps/${encodeURIComponent(r.slug)}`, r.message)),
    gaps: report.sessionGaps.map((s) => item(s.session, library(s.openId), `No summary (${s.mission})`, s.date || null)),
  };
}

function knowledgeChecks(titles: Map<string, string>): Found & { logs: HealthItem[] } {
  const { report: r } = getKnowledgeHealth();
  const name = (id: string) => titles.get(`vault/lessons/${id}/README.md`) ?? id;
  const kb = (bytes: number) => `${Math.round(bytes / 1024)} KB`;
  const memory = r.instructions.memoryIndex;
  return {
    "lessons-unverified": r.lessons.stale.map((l) => item(l.title, lesson(l.id), `Last verified ${l.last_verified}`, l.last_verified ?? null)),
    lessons: [
      ...r.lessons.problems.filter((p) => p.errors.length).map((p) => item(name(p.id), lesson(p.id), p.errors.join("; "))),
      ...r.lessons.deadSources.map((s) => item(name(s.id), lesson(s.id), `Source not found: ${s.detail ?? s.source}`)),
      ...r.lessons.dangling.map((d) => item(name(d.id), lesson(d.id), `Replaced by "${d.superseded_by}", which is not a lesson`)),
      ...r.lessons.duplicates.map((ids) => item(ids.map(name).join(", "), lesson(ids[0]), "Same title")),
    ],
    "vault-sources": r.vaultSources.map((s) => item(titles.get(s.item) ?? s.item, library(s.item), `Source not found: ${s.detail ?? s.source}`)),
    "known-issues": r.knownIssues.staleOpen.map((k) => item(`${k.id} ${k.title}`, library(KNOWN_ISSUES), `Last seen ${k.lastSeen}`, k.lastSeen ?? null)),
    "loaded-size": [
      // The workspace's own CLAUDE.md is listed too when it is absent; nothing imports it.
      ...r.instructions.missingImports.map((file) => item(`${path.basename(file)} is missing`, null, path.resolve(file) === path.resolve(WORKSPACE_ROOT, "CLAUDE.md") ? null : `Imported from the folder ${path.basename(path.dirname(file))}`)),
      ...(r.instructions.importsUnapproved ? [item("Imports from outside the workspace are not approved", null, "Start Claude in the workspace and accept the question.")] : []),
      ...(memory?.overLimit ? [item("MEMORY.md is larger than a session loads", null, `${memory.lines} lines, ${kb(memory.bytes)}`)] : []),
    ],
    logs: r.logs.invalidV2.map((l) => {
      const rel = l.rel.replace(/interaction-log\.md$/, "summary.md");
      const folder = path.posix.basename(path.posix.dirname(l.rel));
      return item(titles.get(rel) ?? folder, library(rel), l.errors.join("; "), /^\d{4}-\d{2}-\d{2}/.exec(folder)?.[0] ?? null);
    }),
  };
}

async function fileLinks(): Promise<HealthItem[]> {
  return (await brokenMarkdownLinksAsync(WORKSPACE_ROOT, { cache: linkCache })).broken.map((b) =>
    item(b.title, library(b.file), b.kind === "heading"
      ? `No heading "${b.anchor}" in ${b.targetTitle ? `"${b.targetTitle}"` : b.target}`
      : b.kind === "case" ? `${b.target} differs in upper and lower case` : `${b.target} isn't there`));
}

function projectFiles(): HealthItem[] {
  const invalid: InvalidProjectManifest[] = [];
  readProjectDocuments(WORKSPACE_ROOT, (file) => invalid.push(file));
  return invalid.map((p) => item(p.names[0] ?? p.keys[0] ?? path.posix.basename(path.posix.dirname(p.file)), p.keys[0] ? `/projects/${encodeURIComponent(p.keys[0])}?tab=settings` : "/projects", "The project file doesn't load"));
}

export async function loadHealth(now = new Date()): Promise<Health> {
  const found: Partial<Record<CheckId, HealthItem[] | null>> = {};
  const unread: HealthUnread[] = [];
  const failed = (source: string, reason: string, ...ids: CheckId[]) => {
    for (const id of ids) found[id] = null;
    unread.push({ source, reason });
  };
  let titles = new Map<string, string>();
  let gaps: HealthItem[] | null = null;
  try {
    const { titles: t, gaps: g, ...checks } = await contentChecks(now);
    [titles, gaps] = [t, g];
    Object.assign(found, checks);
  } catch {
    failed("content", "The content folder can't be read.", "reports-unread", "wiki-links", "mission-status", "inbox-old", "roadmaps");
  }
  try {
    const { logs, ...checks } = knowledgeChecks(titles);
    Object.assign(found, checks);
    // Both halves are needed: with one missing, the number would look complete and isn't.
    found["session-logs"] = gaps ? [...gaps, ...logs] : null;
  } catch {
    failed("knowledge", "The lessons and session logs can't be checked.", "lessons-unverified", "lessons", "vault-sources", "known-issues", "loaded-size", "session-logs");
  }
  const single = async (id: CheckId, source: string, reason: string, run: () => HealthItem[] | Promise<HealthItem[]>) => {
    try {
      found[id] = await run();
    } catch {
      failed(source, reason, id);
    }
  };
  await single("file-links", "links", "The links between files can't be checked.", fileLinks);
  await single("project-files", "projects", "The project files can't be checked.", projectFiles);
  await single("activation", "activation", "The activation state can't be read.", () =>
    pendingGroups(WORKSPACE_ROOT).held.map((h) => item(h.name, "/review?tab=history&kind=activation", HELD[h.reason] ?? h.reason)));
  return buildHealth(found, unread);
}
