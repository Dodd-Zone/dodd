import "server-only";

// The reads behind GET /api/health/content (lib/health-checks.ts). The checks keep the rules of
// lib/data/content-health.ts and of knowledgeHealth(); this gives each finding a title, an address and a date.
// A check says "passing" only when everything it depends on was read: a source that fails takes only its
// own checks with it, and what was not read is named. It only reads.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pendingGroups } from "@dodd/activation";
import { WORKSPACE_CONTENT_DIRS } from "@dodd/core-lib/content-model-defaults";
import { HeaderTooLargeError, readData, splitFrontmatter } from "@dodd/core-lib/frontmatter";
import { readProjectDocuments, type InvalidProjectManifest } from "@dodd/core-lib/project-identity";
import { loadLessons, memoryDirFor } from "@dodd/lessons";
import { localDate } from "@dodd/tasks/derive";
import { CONTENT_DIRS, CONTENT_ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { contentModel, loadContentModel } from "@/lib/content-model";
import { bumpContentGeneration, reuseWhileUnchanged } from "@/lib/content-watch";
import { contentHealth, getContentHealth } from "@/lib/data/content-health";
import { markNotesReadAhead, notesReadAhead, readDoc, readFilesAhead, type Texts } from "@/lib/data/doc-cache";
import { checkFileLinks } from "@/lib/data/file-links";
import { KNOWN_ISSUES, readersOf, readsWhole } from "@/lib/data/health-notes";
import { getKnowledgeHealth } from "@/lib/data/lessons";
import { workspaceToday } from "@/lib/data/tasks";
import { buildHealth, olderThanDays, type CheckId, type Health, type HealthItem, type HealthUnread } from "@/lib/health-checks";
import { pausedWords } from "@/lib/review-paused";
import { classifyItem, itemsList } from "@/lib/scan";
import { shortDay } from "@/lib/zone-time";

/** Unread reports and waiting decisions are flagged after this many days. */
const WAITING_DAYS = 7;

type Found = Partial<Record<CheckId, HealthItem[]>>;

/** A title or a detail as plain text: nothing that can't be seen, and not endless (as in the review list). */
const clean = (value: unknown, max = 300) => {
  const text = String(value).replace(/[\p{Cc}\s]+/gu, " ").replace(/(?!\p{Join_Control})\p{Cf}/gu, "").trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};
const item = (title: unknown, href: string | null, detail: string | null = null, since: string | null = null): HealthItem =>
  ({ title: clean(title), detail: detail === null ? null : clean(detail, 1000), href, since });
/** A day in a sentence: "5 Jun". What is no day stands as the file has it. */
const day = (date: unknown) => (/^\d{4}-(?:0[1-9]|1[0-2])-\d{2}$/.test(String(date)) ? shortDay(String(date), workspaceToday()) : String(date));
const library = (id: string) => `/library?${new URLSearchParams({ item: id })}`;
const lesson = (id: string) => `/library/lessons?${new URLSearchParams({ lesson: id })}`;
/** The Library opens what lies in a content folder; a file directly in content/ has no address. */
const fileAddress = (file: string) => (file.includes("/") && CONTENT_DIRS.has(file.split("/")[0]) ? library(file) : null);
/** The addresses the Roadmaps page answers. */
const roadmap = (slug: string) => (/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,120}$/.test(slug) ? `/roadmaps/${encodeURIComponent(slug)}` : null);
const HELD: Record<string, string> = {
  "outside-root": "It is a link that leads out of its folder",
  alias: "It is a second link to another skill",
  "duplicate-key": "Two apps have the same name",
};

// ---------------------------------------------------------------- what could not be read

/** `whole`: the checks can't run at all. Otherwise they ran without this file or folder. */
interface Gap { source: string; reason: string; ids: CheckId[]; whole: boolean }

/** The checks that read each content folder, besides the links, which are checked across all of them. */
const OWN: Record<string, CheckId[]> = {
  missions: ["mission-status", "session-logs"],
  vault: ["vault-sources", "lessons", "lessons-unverified", "known-issues"],
  "ops-runs": ["reports-unread"],
  inbox: ["inbox-old"],
  roadmaps: ["roadmaps"],
  tasks: ["roadmaps"],
  projects: ["project-files", "activation"],
};
/** Every folder the item scan reads: one added there is one here. */
const FOLDERS = Object.fromEntries(WORKSPACE_CONTENT_DIRS.map((folder) => [folder, OWN[folder] ?? []]));
const LINKS: CheckId[] = ["wiki-links", "file-links"];
const DAMAGED = "The front matter of this file is damaged.";
/** What is wrong with front matter that was opened and can't be read, or null; the readers treat such a file as if it had none. */
function damaged(raw: string, data: unknown): string | null {
  if (data && typeof data === "object" && Object.keys(data).length) return null;
  if (!/^\uFEFF?---(?!-)/.test(raw)) return null;
  try {
    const parts = splitFrontmatter(raw);
    if (parts) readData(parts, true);
    return parts ? null : DAMAGED;
  } catch (err) {
    return err instanceof HeaderTooLargeError ? `Its text can be read, its fields can't: ${err.message}.` : DAMAGED;
  }
}

/** A folder that can't be read. Activation also reads the skill folders, so what it found there stays. */
const unreadableFolder = (source: string, reason: string, ids: CheckId[]): Gap[] => [
  { source, reason, ids: ids.filter((id) => id !== "activation"), whole: true },
  { source, reason, ids: ids.filter((id) => id === "activation"), whole: false },
];

/** The folders where something could not be read the last time. */
let closed = new Set<string>();
let known = "";
/** The watcher doesn't hear of a folder's new rights, or of one that took another's place (lib/content-watch.ts): when that happened
 *  to a folder of content/, or to one that was closed, the scans are done anew. */
function noticeFolders(): void {
  const now = ["", ...Object.keys(FOLDERS), ...closed].map((folder) => {
    try {
      const { ino, ctimeNs } = fs.statSync(path.join(CONTENT_ROOT, folder), { bigint: true });
      return `${ino} ${process.platform === "win32" ? "" : ctimeNs}`; // there a read may move it
    } catch {
      return "";
    }
  }).join("\n");
  if (now !== known) bumpContentGeneration();
  known = now;
}

function findGaps(): Gap[] {
  const model = contentModel();
  const gaps: Gap[] = [];
  closed = new Set();
  const all = [...new Set([...Object.values(FOLDERS).flat(), ...LINKS])];
  try {
    fs.readdirSync(CONTENT_ROOT);
  } catch {
    return unreadableFolder("content", "The folder content/ can't be read.", all);
  }
  const file = (rel: string) => {
    const readers = readersOf(rel, model);
    // What no check reads is not opened.
    if (!readers.length && !classifyItem(rel, model)) return;
    const source = /\/(README|summary|interaction-log)\.md$/.test(rel) ? path.posix.dirname(rel) : rel;
    const doc = readDoc(path.join(CONTENT_ROOT, rel));
    if (!doc) {
      closed.add(path.posix.dirname(rel));
      gaps.push({ source, reason: "This file can't be read.", ids: [...readers, "wiki-links"], whole: false });
    } else {
      const reason = readers.length ? damaged(doc.raw, doc.data) : null;
      if (reason) gaps.push({ source, reason, ids: readers, whole: false });
    }
  };
  for (const [folder, own] of Object.entries(FOLDERS)) {
    const ids = [...own, ...LINKS];
    const walk = (rel: string) => {
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(path.join(CONTENT_ROOT, rel), { withFileTypes: true });
      } catch (e) {
        // A folder that isn't there is empty, not unreadable.
        if (notThere(e, path.join(CONTENT_ROOT, rel))) return;
        closed.add(rel);
        if (rel === folder) gaps.push(...unreadableFolder(folder, `The folder content/${folder} can't be read.`, ids));
        else gaps.push({ source: rel, reason: "This folder can't be read.", ids, whole: false });
        return;
      }
      for (const entry of entries) {
        if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
        const at = `${rel}/${entry.name}`;
        if (entry.isDirectory()) walk(at);
        else if (entry.name.endsWith(".md")) file(at);
      }
    };
    walk(folder);
  }
  return gaps;
}

/** Every note that the checks read, opened several at once: for a page asked for before the notes were read ahead
 *  (lib/data/read-ahead.ts), and in next dev. What can't be read here is left to the checks. */
async function readAhead(): Promise<Texts> {
  const model = contentModel();
  const files: { file: string; document: boolean }[] = [];
  const walk = async (rel: string): Promise<void> => {
    const entries = await fs.promises.readdir(path.join(CONTENT_ROOT, rel), { withFileTypes: true }).catch(() => []);
    await Promise.all(entries.map(async (entry) => {
      if (entry.name.startsWith(".") || entry.name === "node_modules") return;
      const at = `${rel}/${entry.name}`;
      if (entry.isDirectory()) await walk(at);
      else if (entry.isFile() && entry.name.endsWith(".md")) {
        const document = readsWhole(at, model);
        // The link check reads the others, except what nobody should edit.
        if (document || !/(^ops-runs|\/evidence)\//.test(at)) files.push({ file: path.join(CONTENT_ROOT, at), document });
      }
    }));
  };
  await Promise.all([...CONTENT_DIRS].map(walk));
  return readFilesAhead(files);
}

let opening: Promise<Texts | undefined> | null = null;

/** Not there: also what would lie under a file, which Linux calls ENOTDIR and Windows ENOENT. Something that is
 *  there, such as a file where a folder belongs or a link to nothing, can't be read. */
function notThere(e: unknown, abs: string): boolean {
  const code = (e as NodeJS.ErrnoException).code;
  if (code !== "ENOENT" && code !== "ENOTDIR") return false;
  try {
    fs.lstatSync(abs);
    return false;
  } catch {
    return true;
  }
}

/** Whether something that is there can't be read; what isn't there is no fault. */
function cantRead(abs: string, read: (abs: string) => unknown): boolean {
  try {
    read(abs);
    return false;
  } catch (e) {
    return !notThere(e, abs);
  }
}

/** What the activation, size and known-issue checks read outside the walk of content/. */
function otherGaps(): Gap[] {
  const gaps: Gap[] = [];
  const gap = (source: string, reason: string, id: CheckId) => gaps.push({ source, reason, ids: [id], whole: false });
  for (const folder of [".claude/skills", ".agents/skills"]) {
    if (cantRead(path.join(WORKSPACE_ROOT, folder), (at) => fs.readdirSync(at))) gap(folder, "This folder can't be read.", "activation");
  }
  let projects: fs.Dirent[] = [];
  try {
    projects = fs.readdirSync(path.join(CONTENT_ROOT, "projects"), { withFileTypes: true });
  } catch {
    /* absent, or named by the walk */
  }
  for (const project of projects.filter((p) => p.isDirectory())) {
    if (cantRead(path.join(CONTENT_ROOT, "projects", project.name, "project.yaml"), (at) => fs.readFileSync(at))) gap(`projects/${project.name}`, "The project file can't be read.", "activation");
  }
  if (cantRead(path.join(CONTENT_ROOT, KNOWN_ISSUES), (at) => fs.readFileSync(at))) gap(path.posix.dirname(KNOWN_ISSUES), "This file can't be read.", "known-issues");
  if (cantRead(path.join(memoryDirFor(WORKSPACE_ROOT), "MEMORY.md"), (at) => fs.readFileSync(at))) gap("MEMORY.md", "This file can't be read.", "loaded-size");
  return gaps;
}

/** An error may quote a path of this computer: only its last name stays. */
const noPaths = (text: string) =>
  text.replace(/(?:(?<![A-Za-z])[A-Za-z]:[\\/]|\\\\|(?<=^|[\s'"(])\/(?=[^\s/'"]+\/))[^'"]*/g, (found) => path.posix.basename(found.replace(/\\/g, "/")));

// ---------------------------------------------------------------- the checks

interface Gapped { folder: string; item: HealthItem }

async function contentChecks(now: Date, failed: () => void): Promise<Found & { gaps: Gapped[]; titles: Map<string, string> }> {
  // The roadmap audit can fail by itself; the rest of the report then still stands.
  const report = await getContentHealth().catch(async () => {
    const rest = await contentHealth(() => []);
    failed();
    return rest;
  });
  const items = itemsList(); // as the report reads them, not as this request's frame did
  // A session whose summary has no title, or a damaged one, is called by its folder, not "summary".
  const titles = new Map(items.map((i) => [i.id, i.kind === "session" && i.title === "summary" ? path.posix.basename(path.posix.dirname(i.id)) : i.title]));
  const today = workspaceToday();
  const reportDate = (date: string, mtime: number) => {
    const written = /^\d{4}-\d{2}-\d{2}/.exec(date ?? "")?.[0];
    return written && Number.isFinite(Date.parse(written)) ? written : localDate(new Date(mtime));
  };
  return {
    titles,
    "reports-unread": items
      .filter((i) => i.kind === "report" && !i.reviewed && i.status !== "archived")
      .map((i) => ({ i, date: reportDate(i.date, i.mtime) }))
      .filter(({ date }) => olderThanDays(date, WAITING_DAYS, now.getTime(), today))
      .map(({ i, date }) => item(i.title, library(i.id), null, date)),
    "wiki-links": report.brokenLinks.map((b) => item(titles.get(b.sourceId) ?? b.sourceTitle, library(b.sourceId), `[[${b.target}]] names no page`)),
    "mission-status": report.missionProblems.map((m) => item(m.title, `/missions/${encodeURIComponent(m.id.split("/")[1])}`, m.status ? `Unknown status "${m.status}"` : "No status")),
    "inbox-old": report.staleInbox.map((n) => item(n.title, `/inbox?${new URLSearchParams({ note: n.id })}`, null, n.date)),
    roadmaps: report.roadmapProblems.map((r) => item(titles.get(`roadmaps/${r.slug}/README.md`) ?? r.slug, roadmap(r.slug), noPaths(r.message))),
    gaps: report.sessionGaps.map((s) => ({ folder: path.posix.dirname(s.openId), item: item(s.session, library(s.openId), `No summary (${s.mission})`, s.date || null) })),
  };
}

/** A session without a summary whose log is also faulty is one item, at an address that exists. */
function sessionLogs(gaps: Gapped[], logs: { rel: string; errors: string[] }[], titles: Map<string, string>): HealthItem[] {
  const byFolder = new Map(gaps.map((g) => [g.folder, { ...g.item }]));
  const out = [...byFolder.values()];
  for (const log of logs) {
    const folder = path.posix.dirname(log.rel);
    const gap = byFolder.get(folder);
    if (gap) {
      gap.detail = clean(`${gap.detail}; ${log.errors.join("; ")}`, 1000);
      continue;
    }
    const summary = `${folder}/summary.md`;
    const name = path.posix.basename(folder);
    const address = fs.existsSync(path.join(CONTENT_ROOT, summary)) ? summary : log.rel;
    out.push(item(titles.get(summary) ?? name, library(address), log.errors.join("; "), /^\d{4}-\d{2}-\d{2}/.exec(name)?.[0] ?? null));
  }
  return out;
}

function knowledgeChecks(titles: Map<string, string>, gap: (source: string, reason: string) => void): Found & { logs: { rel: string; errors: string[] }[] } {
  const { report: r } = getKnowledgeHealth();
  const name = (id: string) => titles.get(`vault/lessons/${id}/README.md`) ?? id;
  const kb = (bytes: number) => `${Math.round(bytes / 1024)} KB`;
  const memory = r.instructions.memoryIndex;
  const rules = {
    twice: ["Dodd's rules load twice", "CLAUDE.md brings them, too, beside .claude/rules/dodd-core.md. Take them, or the line that brings them, out of CLAUDE.md."],
    stale: ["Dodd's rules are not the ones of this version", "The next update writes them again, unless a link or your own import stands in the way; doctor.mjs says which."],
    newer: ["Dodd's rules are newer than this Dodd", "Update this Dodd. Until then the file stays as it is. If it is wrong, or you want this version's rules, delete .claude/rules/dodd-core.md; the next update writes it again."],
    edited: ["Dodd's rules were edited in this workspace, or have a merge conflict", "No update replaces them. Move your changes to CLAUDE.md and delete .claude/rules/dodd-core.md; the next update writes it again."],
    missing: ["Dodd's rules are missing", "The next update writes them, unless a link or your own import stands in the way; doctor.mjs says which."],
  }[r.instructions.coreRules as string];
  // An instruction file that is there but can't be read is not "missing".
  const absent = r.instructions.missingImports.filter((file) => {
    const unreadable = cantRead(file, (at) => fs.readFileSync(at));
    if (unreadable) gap(path.basename(file), "This file can't be read.");
    return !unreadable;
  });
  const outside = r.instructions.files.some((f) => {
    const rel = path.relative(WORKSPACE_ROOT, f.file);
    return rel.startsWith("..") || path.isAbsolute(rel);
  });
  const settings = process.env.DODD_CLAUDE_JSON || path.join(os.homedir(), ".claude.json");
  if (outside && cantRead(settings, (at) => JSON.parse(fs.readFileSync(at, "utf8")))) gap("Claude settings", "The record of approved imports can't be read.");
  return {
    "lessons-unverified": r.lessons.stale.map((l) => item(l.title, lesson(l.id), `Last verified ${day(l.last_verified)}`, l.last_verified ?? null)),
    lessons: [
      ...r.lessons.problems.filter((p) => p.errors.length).map((p) => item(name(p.id), lesson(p.id), p.errors.join("; "))),
      ...r.lessons.deadSources.map((s) => item(name(s.id), lesson(s.id), `Source not found: ${s.detail ?? s.source}`)),
      ...r.lessons.dangling.map((d) => item(name(d.id), lesson(d.id), `Replaced by "${d.superseded_by}", which is not a lesson`)),
      ...r.lessons.duplicates.map((ids) => item(ids.map(name).join(", "), lesson(ids[0]), "Same title")),
    ],
    "vault-sources": r.vaultSources.map((s) => item(titles.get(s.item) ?? s.item, library(s.item), `Source not found: ${s.detail ?? s.source}`)),
    "known-issues": r.knownIssues.staleOpen.map((k) => item(`${k.id} ${k.title}`, library(KNOWN_ISSUES), `Last seen ${day(k.lastSeen)}`, k.lastSeen ?? null)),
    "loaded-size": [
      // The workspace's own CLAUDE.md is listed too when it is absent; nothing imports it.
      ...absent.map((file) => item(`${path.basename(file)} is missing`, null, path.resolve(file) === path.resolve(WORKSPACE_ROOT, "CLAUDE.md") ? null : `Imported from the folder ${path.basename(path.dirname(file))}`)),
      ...(r.instructions.importsUnapproved ? [item("Imports from outside the workspace are not approved", null, "Start Claude in the workspace and accept the question. After a No it doesn't come again: turn on \"External CLAUDE.md includes\" in /config.")] : []),
      ...(rules ? [item(rules[0], null, rules[1])] : []),
      ...(memory?.overLimit ? [item("MEMORY.md is larger than a session loads", null, `${memory.lines} lines, ${kb(memory.bytes)}`)] : []),
    ],
    logs: r.logs.invalidV2,
  };
}

/** Why lessons were not checked, and the words for who fixes it. `whole`: none was checked for age. */
function unapprovedLessons(): { reason: string; fixes: Partial<Record<CheckId, string>>; whole: boolean } | null {
  const { activation, pending } = loadLessons(WORKSPACE_ROOT);
  const first = "You approve the lessons first, in Review.";
  const rest = "agents repair what else is listed.";
  if (activation.status === "corrupt") {
    return { reason: pausedWords("lesson", true).why, whole: true, fixes: { "lessons-unverified": first, lessons: `You approve the lessons again, in Review; ${rest}` } };
  }
  if (activation.status === "none") {
    // With only damaged lessons there is nothing to approve.
    return activation.paused ? { reason: "No lesson has been approved on this computer.", whole: true, fixes: { "lessons-unverified": first, lessons: `You approve the lessons first, in Review; ${rest}` } } : null;
  }
  const waiting = pending.filter((p) => p.kind === "new" || p.kind === "too-large" || p.kind === "damaged").length;
  if (!waiting) return null;
  return {
    reason: waiting === 1 ? "1 lesson isn't approved yet and wasn't checked." : `${waiting} lessons aren't approved yet and weren't checked.`,
    whole: false,
    fixes: { "lessons-unverified": "You approve the new lessons in Review; you check the others and mark them verified, or ask an agent to.", lessons: `You approve the new lessons in Review; ${rest}` },
  };
}

async function fileLinks(texts: Texts | undefined, gap: (source: string, reason: string) => void): Promise<HealthItem[]> {
  const { broken, unread } = await checkFileLinks({ texts });
  for (const u of unread) {
    const folder = path.posix.dirname(u.file);
    // "../README.md" lies in the workspace itself: its folder has no name.
    gap(/\/(README|summary|interaction-log)\.md$/.test(u.file) && path.posix.basename(folder) !== ".." ? folder : u.file,
      u.why === "too-large" ? "This file is over 2 MB and was not checked." : u.file.endsWith(".md") ? "This file can't be read." : "This folder can't be read.");
  }
  return broken.map((b) =>
    item(b.title, fileAddress(b.file), b.kind === "heading"
      ? `No heading "${b.anchor}" in ${b.targetTitle ? `"${b.targetTitle}"` : b.target}`
      : b.kind === "case" ? `${b.target} differs in upper and lower case` : `${b.target} isn't there`));
}

function projectFiles(): HealthItem[] {
  const invalid: InvalidProjectManifest[] = [];
  readProjectDocuments(WORKSPACE_ROOT, (file) => invalid.push(file));
  // A project whose file doesn't load has no page of its own.
  return invalid.map((p) => item(p.names[0] ?? p.keys[0] ?? path.posix.basename(path.posix.dirname(p.file)), "/projects", "The project file doesn't load"));
}

export async function loadHealth(now = new Date()): Promise<Health> {
  // The page and its open problem ask at the same time.
  const texts = notesReadAhead() ? undefined : await (opening ??= readAhead().catch(() => undefined).finally(() => { opening = null; }));
  markNotesReadAhead();
  const found: Partial<Record<CheckId, HealthItem[] | null>> = {};
  noticeFolders();
  const gaps = reuseWhileUnchanged("health-unread", [CONTENT_ROOT], findGaps);
  const failed = (source: string, reason: string, ...ids: CheckId[]) => gaps.push({ source, reason, ids, whole: true });
  let titles = new Map<string, string>();
  let sessionGaps: Gapped[] | null = null;
  try {
    const { titles: t, gaps: g, ...checks } = await contentChecks(now, () => {
      if (!gaps.some((x) => x.whole && x.ids.includes("roadmaps"))) failed("roadmaps", "The roadmaps can't be checked.", "roadmaps");
    });
    [titles, sessionGaps] = [t, g];
    Object.assign(found, checks);
  } catch {
    failed("content", "The content checks couldn't run.", "reports-unread", "wiki-links", "mission-status", "inbox-old", "roadmaps");
  }
  let fixes: Partial<Record<CheckId, string>> = {};
  try {
    const { logs, ...checks } = knowledgeChecks(titles, (source, reason) => gaps.push({ source, reason, ids: ["loaded-size"], whole: false }));
    Object.assign(found, checks);
    // Both halves are needed: with one missing, the number would look complete and isn't.
    if (sessionGaps) found["session-logs"] = sessionLogs(sessionGaps, logs, titles);
    else failed("knowledge", "The session logs can't be checked.", "session-logs");
    const unapproved = unapprovedLessons();
    if (unapproved) {
      fixes = unapproved.fixes;
      // Without an approval their sources and titles weren't compared either.
      gaps.push({ source: "lessons", reason: unapproved.reason, ids: ["lessons-unverified"], whole: unapproved.whole });
      gaps.push({ source: "lessons", reason: unapproved.reason, ids: ["lessons"], whole: false });
    }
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
  await single("file-links", "links", "The links between files can't be checked.", () =>
    fileLinks(texts, (source, reason) => gaps.push({ source, reason, ids: ["file-links"], whole: false })));
  await single("project-files", "projects", "The project files can't be checked.", projectFiles);
  await single("activation", "activation", pausedWords("activation", true).why, () => {
    const { status, held } = pendingGroups(WORKSPACE_ROOT);
    if (status === "corrupt") throw new Error(status);
    // Review history doesn't hold these; the reason stands in the row.
    return held.map((h) => item(h.name, null, HELD[h.reason] ?? h.reason));
  });
  gaps.push(...otherGaps());
  // The statuses come from content.yaml; with a damaged one the built-in ones would stand in for them.
  if (loadContentModel().error) failed("content.yaml", "content.yaml can't be read, so the statuses can't be checked.", "mission-status");
  // Never "passing" for what was not read.
  const unread = new Map<string, HealthUnread>();
  for (const { source, reason, ids, whole } of gaps) {
    const entry = unread.get(source) ?? { source: clean(titles.get(`${source}/README.md`) ?? titles.get(`${source}/summary.md`) ?? titles.get(source) ?? source), place: clean(source), reason, checks: [] };
    unread.set(source, entry);
    entry.checks.push(...ids.filter((id) => !entry.checks.includes(id)));
    for (const id of ids) if (whole || found[id]?.length === 0) found[id] = null;
  }
  return buildHealth(found, [...unread.values()], fixes);
}
