import "server-only";

// The reads behind GET /api/names (lib/names.ts ranks and shows). It reads names only and writes nothing of its own. A
// source that can't be read is named by a fixed sentence (a store's own error may hold a path), never read as empty.
//
// A question is asked on every keystroke, so the names are kept in memory: a source is read again when the dates of its
// files change (a watcher for the content tree), and what couldn't be read is asked for again. What waits for the owner
// and the sessions are slow to read: an old answer of them is replaced beside the question, not before it.

import fs from "node:fs";
import path from "node:path";
import yaml from "js-yaml";
import { loadTaskSettings } from "@dodd/tasks";
import { readProjectDocuments, type InvalidProjectManifest, type ManifestRecord } from "@dodd/core-lib/project-identity";
import { jobSources } from "@dodd/jobs";
import { CONTENT_ROOT, itemRoot, ROOT, STATE_ROOT, VAULT_DIRS, WORKSPACE_ROOT } from "@/lib/config";
import { readDoc, readListing } from "@/lib/data/doc-cache";
import { loadOpenItems } from "@/lib/data/counts";
import { loadRoadmaps } from "@/lib/data/roadmaps";
import { KIND_NAMES } from "@/lib/review-queue";
import { loadSessionList } from "@/lib/data/session-list";
import { taskStore } from "@/lib/data/tasks";
import { displayTitle } from "@/lib/format/display";
import { parseFrontmatter } from "@/lib/frontmatter.mjs";
import { cleanQuery, fold, prepareName, searchNames, type NameKind, type NameQuery, type NameRecord, type NameSearch, type NameUnread, type PreparedName } from "@/lib/names";
import { reviewStamp } from "@/lib/review-reader";
import { buildItem, classifyItem, itemRoots, loadJobsConfig, type Item } from "@/lib/scan";
import { LOADER_LIMIT, type SessionRow } from "@/lib/session-list";

/** A file written this shortly before a read may change again under the same date, as in lib/review-index.ts. */
const SETTLE_MS = 2_000;
/** Not every change of what waits, of a pack's jobs or of a roadmap's steps shows in a file date, and transcripts are written all the time.
 *  Checked when somebody asks: no timer. */
const MAX_AGE_MS = 30_000;

/** `again`: something couldn't be read, so the next question reads once more: a right can come back without a new date. */
interface Loaded { records: PreparedName[]; unread: NameUnread[]; again: boolean }

const codeOf = (err: unknown) => (err as NodeJS.ErrnoException)?.code ?? "";
/** Not there. On Linux also a path below a file; the read of that folder itself names the file in its place. */
const absent = (err: unknown) => codeOf(err) === "ENOENT" || (codeOf(err) === "ENOTDIR" && process.platform !== "win32");
const statOf = (file: string): fs.Stats | undefined => {
  try {
    return fs.statSync(file);
  } catch (err) {
    if (absent(err)) return undefined;
    throw err;
  }
};
const dateOf = (file: string) => {
  try {
    return fs.statSync(file).mtimeMs;
  } catch {
    return 0;
  }
};
const several = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const address = (page: string, name: string, value: string) => `${page}?${new URLSearchParams({ [name]: value })}`;
const loaded = (records: NameRecord[], unread: NameUnread[], again = unread.length > 0): Loaded => ({ records: records.map(prepareName), unread, again });

/** The files a source came from, with their dates, as one key. */
class Stamp {
  lines: string[] = [];
  newest = 0;
  /** Paths that are there and may not be looked at. */
  refused = 0;
  private failed(file: string, err: unknown) {
    this.lines.push(`${file}:${codeOf(err)}`);
    if (codeOf(err) !== "ENOENT" && codeOf(err) !== "ENOTDIR") this.refused += 1;
  }
  add(file: string): void {
    try {
      const s = fs.statSync(file);
      this.lines.push(`${file}:${s.mtimeMs}:${s.size}`);
      this.newest = Math.max(this.newest, s.mtimeMs);
    } catch (err) {
      this.failed(file, err);
    }
  }
  /** The paths in a folder. */
  list(dir: string): string[] {
    try {
      const names = fs.readdirSync(dir);
      this.lines.push(`${dir}:${names.length}`);
      return names.map((name) => path.join(dir, name));
    } catch (err) {
      this.failed(dir, err);
      return [];
    }
  }
}

interface Kept { key: string; at: number; trusted: boolean; value?: Loaded; run?: Promise<Loaded> }
const cache = new Map<string, Kept>();

/** The last read of a source while its files look unchanged. A source that changed is always waited for, and one that
 *  couldn't be read, or whose files were still being written, is read again at once. A `behind` source is slow to read:
 *  unchanged, it goes by age alone, and its old answer is given first and the read follows it. */
async function kept(id: string, stamp: Stamp, load: () => Loaded | Promise<Loaded>, { behind = false, maxAge = Infinity } = {}): Promise<Loaded> {
  const key = stamp.lines.join("|"), started = Date.now();
  let entry = cache.get(id);
  if (entry?.key !== key) cache.set(id, (entry = { key, at: started, trusted: false }));
  else if (entry.value && started - entry.at < maxAge && (behind || (entry.trusted && !entry.value.again))) return entry.value;
  const mine = entry, old = behind ? mine.value : undefined;
  mine.run ??= new Promise<void>((resolve) => (old ? setImmediate(resolve) : resolve()))
    .then(load)
    .then((value) => Object.assign(mine, { value, at: Date.now(), trusted: stamp.newest < started - SETTLE_MS }).value!)
    .finally(() => { mine.run = undefined; });
  if (!old) return mine.run;
  mine.run.catch(() => { /* the next question reads again */ });
  return old;
}

/** A source that fails as a whole is named, and the others are still searched. */
function guarded(source: NameKind, reason: string, run: () => Loaded): Loaded {
  try {
    return run();
  } catch {
    return loaded([], [{ source, reason }]);
  }
}

// ---- tasks

function readTasks(): Promise<Loaded> {
  const dir = path.join(CONTENT_ROOT, "tasks"), stamp = new Stamp();
  for (const file of stamp.list(dir)) stamp.add(file);
  return kept("task", stamp, () => guarded("task", "The tasks can't be read.", () => {
    statOf(dir); // the store takes a folder it may not look at for none
    const tasks = taskStore().list();
    const broken = tasks.filter((t) => t.broken).length;
    return loaded(
      tasks.map((t) => ({ kind: "task", id: t.id, title: t.title, hint: t.key ?? t.id, href: address("/tasks", "task", t.id), keys: [t.key ?? "", t.id], closed: t.category === "closed", at: Date.parse(t.updated) || 0 })),
      broken ? [{ source: "task", reason: `${several(broken, "task file")} can't be read.` }] : [],
    );
  }));
}

// ---- projects

function readProjects(): Promise<Loaded> {
  const settingsFile = path.join(CONTENT_ROOT, "tasks", "settings.yaml"), stamp = new Stamp();
  stamp.add(settingsFile);
  for (const dir of stamp.list(path.join(CONTENT_ROOT, "projects"))) stamp.add(path.join(dir, "project.yaml"));
  return kept("project", stamp, () => guarded("project", "The projects can't be read.", () => {
    const unread: NameUnread[] = [], invalid: InvalidProjectManifest[] = [];
    let manifests: ManifestRecord[] = [];
    try {
      manifests = readProjectDocuments(WORKSPACE_ROOT, (issue) => invalid.push(issue)).canonical;
    } catch {
      unread.push({ source: "project", reason: "The projects' files can't be read." });
    }
    if (invalid.length) unread.push({ source: "project", reason: `${several(invalid.length, "project file")} can't be read.` });
    const settings = loadTaskSettings(CONTENT_ROOT, manifests);
    let refused = false;
    try {
      statOf(settingsFile); // the reader takes a file it may not look at for none
    } catch {
      refused = true;
    }
    if (settings.error || refused) unread.push({ source: "project", reason: "The task settings can't be read." });
    const byKey = new Map(manifests.map((m) => [m.manifest.key, m]));
    return loaded(settings.projects.map((p) => {
      const own = byKey.get(p.key);
      return {
        kind: "project", id: p.key, title: p.name, hint: p.key, href: `/projects/${encodeURIComponent(p.key)}`, keys: [p.key, ...(p.aliases ?? [])],
        closed: own?.manifest.status === "archived", at: own ? dateOf(path.join(WORKSPACE_ROOT, own.directory, "project.yaml")) : 0,
      };
    }), unread);
  }));
}

// ---- roadmaps

const ROADMAP_DATA = ["roadmap.yaml", "roadmap.yml", "roadmap.json"];
/** A header field as text: YAML also gives numbers, dates, booleans and lists. What is none of the first three is absent. */
const textOf = (value: unknown) => {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? undefined : value.toISOString().slice(0, 10);
  return ["string", "number", "boolean"].includes(typeof value) ? String(value).trim() || undefined : undefined;
};

/** A roadmap's title as @dodd/roadmaps takes it: from its data file, else its README. Its steps are not read. */
function roadmapName(dir: string, slug: string): { record: NameRecord; damaged: boolean } {
  let damaged = false, at = 0;
  const read = <T>(file: string, parse: (text: string) => T): T | undefined => {
    try {
      const text = fs.readFileSync(path.join(dir, file), "utf8").replace(/^\uFEFF/, "");
      at = Math.max(at, dateOf(path.join(dir, file)));
      return parse(text);
    } catch (err) {
      if (!absent(err)) damaged = true;
      return undefined;
    }
  };
  const readme = read("README.md", (text) => parseFrontmatter(text));
  let data: Record<string, unknown> = {};
  for (const file of ROADMAP_DATA) {
    const found = read(file, (text) => {
      const value = yaml.load(text);
      if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("no mapping");
      return value as Record<string, unknown>;
    });
    if (found) data = found;
    if (found || damaged) break;
  }
  const front = (readme?.data ?? {}) as Record<string, unknown>;
  return {
    damaged,
    record: {
      kind: "roadmap", id: slug, keys: [slug], href: `/roadmaps/${encodeURIComponent(slug)}`, at, hint: null,
      title: textOf(data.title) ?? textOf(front.title) ?? /^#\s+(.+)$/m.exec(readme?.content ?? "")?.[1].trim() ?? slug,
      closed: false, // the store says it, below
    },
  };
}

function readRoadmaps(): Promise<Loaded> {
  const root = path.join(CONTENT_ROOT, "roadmaps"), stamp = new Stamp();
  for (const dir of stamp.list(root)) for (const file of ["README.md", ...ROADMAP_DATA]) stamp.add(path.join(dir, file));
  return kept("roadmap", stamp, () => guarded("roadmap", "The roadmaps can't be read.", () => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(root, { withFileTypes: true });
    } catch (err) {
      if (codeOf(err) !== "ENOENT") throw err;
      entries = [];
    }
    const unread: NameUnread[] = [];
    const records = entries.filter((e) => e.isDirectory() && !/^[_.]/.test(e.name)).map(({ name }) => {
      const { record, damaged } = roadmapName(path.join(root, name), name);
      if (damaged) unread.push({ source: "roadmap", reason: `The roadmap ${name} can't be read in full.` });
      return record;
    });
    // The project beside the name, and whether the roadmap is closed, are what the Roadmaps page shows, also where the one only
    // follows from the missions and the other from the steps. Asked after the names were read: without it only these two are missing.
    let shown = new Map<string, { project?: string; status: string }>();
    try {
      shown = new Map(loadRoadmaps().map((r) => [r.slug, r]));
    } catch { /* no project beside the names then, and none of them closed */ }
    return loaded(records.map((r) => {
      const own = shown.get(r.id);
      return { ...r, hint: own?.project ?? null, closed: own?.status === "complete" || own?.status === "archived" };
    }), unread);
  }), { maxAge: MAX_AGE_MS });
}

// ---- missions, lessons and Library items: one walk over the content tree

const CLOSED_MISSION = /^(complete|completed|done|closed|archived|cancelled|abandoned|superseded)$/i;
const CLOSED_DOC = /^(retired|disabled|archived|superseded)$/i;

/** The record of one content document. Tasks and roadmaps have their own sources. */
function contentName(item: Item): NameRecord | null {
  const title = displayTitle({ ...item, title: textOf(item.title) }), at = item.mtime, status = textOf(item.status) ?? "";
  if (item.kind === "mission" || item.kind === "lesson") {
    const slug = item.slug ?? path.posix.basename(path.posix.dirname(item.id));
    if (slug.startsWith("_")) return null; // a template, which the pages of both leave out
    if (item.kind === "mission") return { kind: "mission", id: slug, title: title.replace(/^mission:\s*/i, ""), hint: (item as Item & { project?: string }).project ?? null, href: `/missions/${encodeURIComponent(slug)}`, keys: [slug], closed: CLOSED_MISSION.test(status), at };
    return { kind: "lesson", id: slug, title, hint: "Lesson", href: address("/library/lessons", "lesson", slug), keys: [slug], closed: CLOSED_DOC.test(status), at };
  }
  return { kind: "library", id: item.id, title, hint: item.id, href: address("/library", "item", item.id), keys: [item.id, item.slug ?? item.session ?? ""], closed: CLOSED_DOC.test(status), at };
}

/** Empty, zero bytes, or a frontmatter that doesn't parse: the Library still lists it under a title of its own. */
function damagedDoc(file: string): boolean {
  // A header that gave its fields is whole: nothing is opened for it (lib/data/doc-cache.ts).
  if (Object.keys(readListing(file)?.data ?? {}).length) return false;
  const doc = readDoc(file);
  if (!doc) return false;
  if (!doc.raw.trim() || doc.raw.includes("\0")) return true;
  if (doc.content !== doc.raw || !doc.raw.startsWith("---")) return false;
  try {
    parseFrontmatter(doc.raw);
    return false;
  } catch {
    return true;
  }
}

/** `seen` gets every document with the date it had, for the watcher. */
function walkContent(roots: ReturnType<typeof itemRoots>, seen: Map<string, number>): Loaded {
  const records: NameRecord[] = [], failures = new Map<string, number>();
  let again = false;
  const failed = (rel: string, retry: boolean) => {
    const [first, second] = rel.split("/");
    const top = first === "vault" && second && !second.endsWith(".md") ? `vault/${second}` : first;
    failures.set(top, (failures.get(top) ?? 0) + 1);
    again ||= retry;
  };
  const walk = (dir: string, rel: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (err) {
      // ENOTDIR here: a file stands where the folder should be.
      if (codeOf(err) !== "ENOENT") failed(rel, true);
      return;
    }
    for (const entry of entries) {
      const file = path.join(dir, entry.name), id = `${rel}/${entry.name}`;
      if (entry.isDirectory()) {
        if (entry.name !== "node_modules" && !entry.name.startsWith(".")) walk(file, id);
        continue;
      }
      try {
        readOne(file, id, entry);
      } catch {
        failed(id, false); // one odd document never takes the others out of the search
      }
    }
  };
  const readOne = (file: string, id: string, entry: fs.Dirent) => {
    const found = entry.isFile() && entry.name.endsWith(".md") ? classifyItem(id) : null;
    if (!found || found.kind === "task" || found.kind === "roadmap") return;
    const item = buildItem(file, id, found);
    if (!item) {
      try {
        if (statOf(file)) failed(id, true);
      } catch {
        failed(id, true);
      }
      return;
    }
    seen.set(file, item.mtime);
    if (damagedDoc(file)) failed(id, false);
    const record = contentName(item);
    if (record) records.push(record);
  };
  for (const root of roots) walk(root.dir, root.prefix);
  // A folder that may not even be looked at is not among the roots.
  for (const name of VAULT_DIRS.filter((n) => !OWN_SOURCE.has(n) && !roots.some((r) => r.prefix === n))) {
    try {
      statOf(path.join(itemRoot(name), name));
    } catch {
      failed(name, true);
    }
  }
  // The whole vault holds both the lessons and Library items.
  const unread = [...failures].flatMap(([top, n]) => (top === "missions" ? ["mission"] : top === "vault/lessons" ? ["lesson"] : top === "vault" ? ["lesson", "library"] : ["library"])
    .map((source): NameUnread => ({ source, reason: `${several(n, "file or folder", "files or folders")} under ${top} can't be read.` })));
  return loaded(records, unread, again);
}

/** Folders whose names have a source of their own. */
const OWN_SOURCE = new Set(["tasks", "roadmaps"]);

// The content tree is watched here and not through lib/content-watch.ts: that one forgets on a change under any folder
// the dashboard watches, agents' records among them, and a walk on every keystroke is far too slow.
interface Tree { key: string; watchers: fs.FSWatcher[]; watched: boolean; dirty: boolean; due: boolean; at: number; seen: Map<string, number>; value?: Loaded }
let tree: Tree | null = null;

/** Stop watching the content tree: the next question walks it again. For tests, before a watched folder is moved. */
export function closeNameWatchers(): void {
  for (const watcher of tree?.watchers ?? []) watcher.close();
  tree = null;
}

function watchTree(key: string, roots: ReturnType<typeof itemRoots>): Tree {
  closeNameWatchers();
  const own: Tree = { key, watchers: [], watched: true, dirty: false, due: false, at: 0, seen: new Map() };
  for (const { dir } of roots) {
    try {
      const watcher = fs.watch(dir, { recursive: true, persistent: false }, (type, name) => {
        if (!name) { own.dirty = true; return; }
        const file = path.join(dir, String(name));
        try {
          const found = fs.statSync(file);
          // On Windows reading a file is reported as a change too: then only another date of a walked document counts.
          const same = (own.seen.get(file) ?? found.mtimeMs) === found.mtimeMs;
          if (type === "change" ? !found.isFile() || same : found.isFile() && !file.endsWith(".md")) return;
        } catch { /* gone */ }
        own.dirty = true;
      });
      watcher.on("error", () => { own.watched = false; });
      own.watchers.push(watcher);
    } catch {
      own.watched = false;
    }
  }
  return own;
}

function walkTree(own: Tree, roots: ReturnType<typeof itemRoots>): Loaded {
  own.dirty = false;
  own.at = Date.now();
  own.seen.clear();
  own.value = undefined; // a walk that fails is never answered with the names from before it
  return (own.value = walkContent(roots, own.seen));
}

/** The last walk while nothing under the content folders changed. One that couldn't read everything is not kept. A watcher
 *  can miss a change, so an old walk is also done again, after the answer. */
function readContent(): Loaded {
  try {
    const roots = itemRoots().filter((r) => !OWN_SOURCE.has(r.prefix));
    // A watcher follows its folder when that is moved: another folder under the same name is watched anew.
    const key = roots.map((r) => `${r.dir}:${fs.statSync(r.dir, { bigint: true, throwIfNoEntry: false })?.ino}`).join("|");
    const own = tree?.key === key ? tree : (tree = watchTree(key, roots));
    if (!own.value || own.value.again || own.dirty || !own.watched) return walkTree(own, roots);
    if (!own.due && Date.now() - own.at >= MAX_AGE_MS) {
      own.due = true;
      setImmediate(() => {
        own.due = false;
        try {
          if (tree === own) walkTree(own, roots);
        } catch { /* the next question walks again, and names it */ }
      });
    }
    return own.value;
  } catch {
    return loaded([], (["mission", "lesson", "library"] as const).map((source) => ({ source, reason: "The content can't be read." })));
  }
}

// ---- jobs

let jobFolders: { key: string; modules: string[]; legacy: string[] } | null = null;

function readJobs(): Promise<Loaded> {
  const stamp = new Stamp();
  stamp.add(path.join(WORKSPACE_ROOT, "dodd.config.yaml"));
  try {
    const key = stamp.lines[0];
    if (jobFolders?.key !== key) {
      const found = jobSources(ROOT, WORKSPACE_ROOT);
      jobFolders = { key, modules: found.moduleRoots, legacy: found.legacyJobDirs ?? [] };
    }
    const jobsIn = (dir: string) => { for (const job of stamp.list(dir)) stamp.add(path.join(job, "config.yaml")); };
    for (const root of jobFolders.modules) {
      for (const module of stamp.list(root)) {
        stamp.add(path.join(module, "dodd.module.yaml"));
        jobsIn(path.join(module, "jobs"));
      }
    }
    for (const dir of jobFolders.legacy) jobsIn(dir);
  } catch { /* the read below names it */ }
  return kept("job", stamp, () => guarded("job", "The jobs can't be read.", () => {
    const jobs = Object.entries(loadJobsConfig());
    const invalid = jobs.filter(([, job]) => job.invalid).length;
    const unread: NameUnread[] = [];
    if (invalid) unread.push({ source: "job", reason: `${several(invalid, "job definition")} can't be read.` });
    if (stamp.refused) unread.push({ source: "job", reason: `${several(stamp.refused, "job folder or file", "job folders or files")} can't be read.` });
    return loaded(jobs.map(([id, job]) => ({ kind: "job", id, title: String(job.name), hint: id, href: address("/system", "job", id), keys: [id], closed: false, at: 0 })), unread);
  }), { maxAge: MAX_AGE_MS });
}

// ---- what waits for the owner

/** Written by the lesson hooks and the lesson reader; nothing that waits is read from them. */
const NOT_WAITING = new Set(["fired.jsonl", "sessions", "index.json"]);
/** What the list leaves unread and is no item of it. */
const OTHER_NAMES = new Set(["roadmap", "mission", "project"]);

function readReview(): Promise<Loaded> {
  const stamp = new Stamp();
  try {
    const lists = reviewStamp(WORKSPACE_ROOT);
    stamp.lines.push(lists.key);
    stamp.newest = lists.newest;
  } catch { /* the read names it */ }
  for (const folder of ["decisions", "proposals", "lessons"]) {
    for (const file of stamp.list(path.join(STATE_ROOT, folder))) if (!NOT_WAITING.has(path.basename(file))) stamp.add(file);
  }
  // A feedback report is a folder of its own.
  for (const dir of stamp.list(path.join(STATE_ROOT, "feedback"))) stamp.add(path.join(dir, "report.json"));
  return kept("review", stamp, async () => {
    try {
      // The read behind the counts every page shows: it is shared, it gives the turn back between its stores, and
      // it never waits for an Inbound provider.
      const open = await loadOpenItems();
      return loaded(
        open.items.map((i) => ({ kind: "review", id: i.id, title: i.title, hint: KIND_NAMES[i.kind][0], href: address("/review", "item", i.id), keys: [i.id, i.id.slice(i.id.indexOf(":") + 1)], closed: false, at: Date.parse(i.waitingSince ?? "") || 0 })),
        // A roadmap's actions and a mission's sessions are no items of the list, and the projects are a source of their own.
        open.unread.filter((u) => !OTHER_NAMES.has(u.source)).map((u) => ({ source: "review", reason: u.reason })),
      );
    } catch {
      return loaded([], [{ source: "review", reason: "What waits for you can't be read." }]);
    }
  }, { behind: true, maxAge: MAX_AGE_MS });
}

// ---- sessions, from the list over all agents (it masks the titles)

function readSessions(): Promise<Loaded> {
  return kept("session", new Stamp(), async () => {
    try {
      const rows: SessionRow[] = [];
      let before: string | undefined, sources: { where: string; reason: string }[];
      do {
        const page = await loadSessionList({ by: "all", limit: LOADER_LIMIT, before });
        rows.push(...page.rows);
        sources = page.sources;
        before = page.next ?? undefined;
        // While the list is fresh a page is made without waiting for anything: other requests get their turn here.
        if (before) await new Promise((resolve) => setImmediate(resolve));
      } while (before);
      return loaded(
        rows.map((r) => ({ kind: "session", id: r.id, title: r.title, hint: r.where, href: address("/sessions", "session", r.id), keys: [r.id.slice(r.id.indexOf(":") + 1), r.id], closed: false, at: Date.parse(r.lastAt ?? r.startedAt ?? "") || 0 })),
        // A session log or a task file that can't be read takes missions and tasks from the list, no name from here.
        sources.filter((u) => u.where !== "logs" && u.where !== "tasks").map((u) => ({ source: "session", reason: `Sessions (${u.where}): ${u.reason}` })),
      );
    } catch {
      return loaded([], [{ source: "session", reason: "The sessions can't be read." }]);
    }
  }, { behind: true, maxAge: MAX_AGE_MS });
}

// ---- the search

const SOURCES: { kinds: NameKind[]; read: () => Loaded | Promise<Loaded> }[] = [
  { kinds: ["task"], read: readTasks },
  { kinds: ["project"], read: readProjects },
  { kinds: ["mission", "library", "lesson"], read: readContent },
  { kinds: ["roadmap"], read: readRoadmaps },
  { kinds: ["review"], read: readReview },
  { kinds: ["job"], read: readJobs },
  { kinds: ["session"], read: readSessions },
];

export async function loadNames(query: NameQuery): Promise<NameSearch> {
  const q = cleanQuery(query.q);
  if (!fold(q).text) return { query: "", groups: [], unread: [] };
  const read = await Promise.all(SOURCES.filter((s) => !query.kind || s.kinds.includes(query.kind)).map((s) => s.read()));
  return { query: q, groups: searchNames(read.flatMap((r) => r.records), { ...query, q }), unread: read.flatMap((r) => r.unread) };
}
