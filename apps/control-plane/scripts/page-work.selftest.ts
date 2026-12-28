// @selftest react-server
// How much one page reads in a workspace that has grown, counted in files and rows and not in time: each source once for all parts of a page,
// after a change only the folder it is in, and never every session for every mission. And that nothing old is shown for it: whatever
// changes on disk is there with the next request.
// Run: node --conditions=react-server --import tsx scripts/page-work.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks, syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import * as React from "react";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-page-work-")));
Object.assign(process.env, { DODD_HOME: root, HOME: root, USERPROFILE: root, DODD_SCHEDULER: "0" });
for (const key of ["DODD_WORKSPACE", "DODD_STAGING", "DODD_GH_ACCOUNTS", "CLAUDE_CONFIG_DIR", "CODEX_HOME"]) delete process.env[key];
registerHooks({ resolve: (name, context, next) => next(name === "next/navigation" ? "next/dist/client/components/navigation.react-server.js" : name, context) });

const at = (rel: string) => path.join(root, ...rel.split("/"));
const OLD = new Date("2026-06-01T08:00:00Z");
const put = (rel: string, text: string, date?: Date) => {
  fs.mkdirSync(path.dirname(at(rel)), { recursive: true });
  fs.writeFileSync(at(rel), text);
  if (date) fs.utimesSync(at(rel), date, date);
};
const MISSIONS = 40, SESSIONS = 5, TASKS = 30, NAMED = 1_200;
const slug = (n: number) => `2026-01-${String(1 + (n % 28)).padStart(2, "0")}-mission-${n}`;
const readme = (n: number, title = `Mission ${n}`) => `---\ntype: mission\ntitle: ${title}\nstatus: active\nproject: ${n % 2 ? "AA" : "BB"}\n---\n\n# ${title}\n`;
const task = (n: number, title = `Task ${n}`) => `---\nid: T-${String(n).padStart(4, "0")}\ntitle: ${title}\nstatus: todo\nowner: me\nproject: AA\nlinks: ["[[${slug(n % MISSIONS)}]]"]\nupdated: 2026-03-01T08:00:00.000Z\n---\n\nText.\n`;
const TASK = "content/tasks/T-0001-a.md", log = (n: number, s: number) => `content/missions/${slug(n)}/sessions/2026-02-${String(s + 1).padStart(2, "0")}-part/summary.md`;

put("dodd.config.yaml", "moduleRoots: []\n");
for (const [key, name] of [["AA", "atlas"], ["BB", "beacon"]]) put(`content/projects/${name}/project.yaml`, `version: 1\nkey: ${key}\nname: ${name}\n`, OLD);
for (let n = 0; n < MISSIONS; n++) {
  put(`content/missions/${slug(n)}/README.md`, readme(n), OLD);
  for (let s = 0; s < SESSIONS; s++) put(log(n, s), `---\nschema: 3\ntitle: Session ${n} ${s}\n---\n\nText.\n`, OLD);
}
for (let n = 1; n <= TASKS; n++) put(`content/tasks/T-${String(n).padStart(4, "0")}-a.md`, task(n), OLD);
put("content/roadmaps/plan/roadmap.yaml", "title: Plan\nproject: AA\nstatus: active\n", OLD);
for (let n = 0; n < NAMED; n++) {
  const id = `c1a0de00-0000-4000-8000-${String(n).padStart(12, "0")}`;
  put(`.claude/projects/-made-up/${id}.jsonl`, `${JSON.stringify({ type: "user", sessionId: id, cwd: "/made/up", entrypoint: "cli", timestamp: "2026-06-01T08:00:00.000Z", message: { role: "user", content: `Größe number ${n}` } })}\n`, new Date(OLD.getTime() + n * 1_000));
}

const CALLS = ["statSync", "readFileSync", "readdirSync"] as const;
/** The paths, from the workspace's folder on, that `run` asks for. */
async function pathsOf<T>(run: () => T | Promise<T>): Promise<{ value: T; count: (call: typeof CALLS[number], what: RegExp) => number }> {
  const calls: Record<string, string[]> = { statSync: [], readFileSync: [], readdirSync: [] };
  const real = Object.fromEntries(CALLS.map((name) => [name, fs[name]]));
  for (const name of CALLS) (fs as unknown as Record<string, unknown>)[name] = (file: unknown, ...rest: unknown[]) => { calls[name]!.push(path.relative(root, String(file)).replaceAll("\\", "/")); return (real[name] as (...args: unknown[]) => unknown)(file, ...rest); };
  syncBuiltinESMExports();
  try {
    return { value: await run(), count: (call, what) => calls[call]!.filter((file) => what.test(file)).length };
  } finally {
    Object.assign(fs, real);
    syncBuiltinESMExports();
  }
}
/** As one request of a page: there React's cache() holds, and nowhere else. */
async function request<T>(run: () => T | Promise<T>): Promise<T> {
  const internals = (React as unknown as Record<string, { A: unknown }>).__SERVER_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE!;
  const kept = new Map<unknown, unknown>(), before = internals.A;
  internals.A = { getCacheForType: (make: () => unknown) => { if (!kept.has(make)) kept.set(make, make()); return kept.get(make); } };
  try {
    return await run();
  } finally {
    internals.A = before;
  }
}
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** Until the watcher has told of it, which takes a moment. */
async function shows(what: string, seen: () => boolean) {
  for (let i = 0; i < 60 && !seen(); i++) await pause(50);
  assert.ok(seen(), what);
}
const ASKS = /^content\/missions\/[^/]+\/sessions\/[^/]+\/summary\.md$/;

after(async () => {
  (await import("../lib/content-watch")).closeContentWatchers();
  (await import("../lib/data/names")).closeNameWatchers();
  // The counter opened the run history. Windows deletes no folder with an open file in it.
  (await import("../lib/jobs")).getJobsService().close();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

test("the page of a project reads each source once for all its parts, and shows what they are", async () => {
  const page = await import("../lib/pages/project");
  const parts = () => request(() => Promise.all([page.loadProjectFacts("AA"), page.loadProjectFigures("AA"), page.loadProjectMissions("AA")]));
  await parts();
  const { value: [facts, figures, missions], count } = await pathsOf(parts);
  assert.deepEqual([facts.error, figures.error, missions.error, facts.missions, missions.rows.length], [undefined, undefined, undefined, MISSIONS / 2, MISSIONS / 2]);
  assert.equal(figures.figures?.open.now, TASKS);
  assert.equal(count("readFileSync", new RegExp(`^content/missions/${slug(1)}/README\\.md$`)), 1, "a mission's file");
  assert.equal(count("readdirSync", /^content\/projects$/) > 0, true, "the counting works");
  // The model of the projects, with the shared counter's own list: the two the page needs. The kept answers beside it only look at the folder.
  const { count: ofList } = await pathsOf(() => request(async () => { const { tasksOfPage } = await import("../lib/data/tasks"); return [tasksOfPage(), tasksOfPage(), tasksOfPage()]; }));
  assert.equal(ofList("statSync", /^content\/tasks\/T-0001-a\.md$/), 1, "the tasks");
});

test("the last activity of the missions doesn't go through every session for every mission", async () => {
  const { loadProjects } = await import("../lib/data/projects"), filter = Array.prototype.filter;
  await request(() => loadProjects());
  let rows = 0;
  Array.prototype.filter = function (this: unknown[], ...args: Parameters<typeof filter>) { rows += this.length; return filter.apply(this, args); } as typeof filter;
  try {
    assert.ok((await request(() => loadProjects())).ok);
  } finally {
    Array.prototype.filter = filter;
  }
  assert.ok(rows < MISSIONS * MISSIONS * SESSIONS, `${rows} rows gone through`);

  const { tasksByMission } = await import("../lib/mission-activity"), slugs = Array.from({ length: MISSIONS }, (_, n) => slug(n));
  let searched = 0;
  slugs.includes = (one) => { searched += 1; return Array.prototype.includes.call(slugs, one); };
  const of = tasksByMission([1, 2, 1 + MISSIONS].map((n) => ({ id: `T-${n}`, links: [`[[${slug(n % MISSIONS)}]]`, "[[no-mission]]"] })) as never, slugs, new Map());
  assert.deepEqual([[...of].map(([key, tasks]) => [key, tasks.map((t) => t.id)]), searched], [[[slug(1), ["T-1", `T-${1 + MISSIONS}`]], [slug(2), ["T-2"]]], 0]);
});

test("after a change only its own folder is looked at again, and it shows", async () => {
  const { itemsList, readItems } = await import("../lib/scan"), { sessionTracking } = await import("../lib/data/tasks");
  const { bumpContentGeneration } = await import("../lib/content-watch");
  const title = (id: string) => itemsList().find((i) => i.id === id)?.title;
  /** Everything is kept, and no change is still on its way. */
  const settled = async () => { await pause(300); bumpContentGeneration(); await pause(5); itemsList(); sessionTracking(); };

  await settled();
  put(TASK, task(1, "Changed on disk"));
  await shows("a changed task", () => title("tasks/T-0001-a.md") === "Changed on disk");
  put(TASK, task(1, "Changed again"));
  const { count } = await pathsOf(() => shows("a task that changed twice", () => title("tasks/T-0001-a.md") === "Changed again" && !!sessionTracking()));
  assert.equal(count("statSync", ASKS), 0, "a changed task has no session log looked at");
  assert.ok(count("statSync", /^content\/tasks\/T-0001-a\.md$/) > 0, "the counting works");

  await settled();
  const mission = `content/missions/${slug(3)}/README.md`;
  put(mission, readme(3, "Renamed"));
  await shows("a changed mission", () => title(`missions/${slug(3)}/README.md`) === "Renamed");
  assert.equal(readItems("missions").items.find((i) => i.id === `missions/${slug(3)}/README.md`)?.title, "Renamed");

  await settled();
  put(log(3, 9), "---\nschema: 3\ntitle: New session\nsession_id: 11111111-2222-4333-8444-555555555555\n---\n\nText.\n");
  await shows("a new session log", () => title(log(3, 9).slice("content/".length)) === "New session");
  await shows("and whose session it is", () => sessionTracking().missions.has("11111111-2222-4333-8444-555555555555"));

  await settled();
  fs.renameSync(at(`content/missions/${slug(5)}`), at("content/missions/2026-01-01-moved"));
  await shows("a moved mission, once", () => !title(`missions/${slug(5)}/README.md`) && title("missions/2026-01-01-moved/README.md") === "Mission 5");

  await settled();
  fs.rmSync(at(log(6, 0)));
  await shows("a deleted log", () => !title(log(6, 0).slice("content/".length)));

  await settled();
  const dates = itemsList().map((i) => i.date || "");
  assert.deepEqual(dates, [...dates].sort((a, b) => b.localeCompare(a)), "the folders together are in one order");
});

test("a folder that changes while only the watcher of the folder around it tells is read again", async () => {
  const { reuseWhileUnchanged, reuseWhileRootsUnchanged } = await import("../lib/content-watch");
  const watched = globalThis as unknown as { __doddContentWatch: { roots: Map<string, fs.FSWatcher> } };
  const inbox = at("content/inbox");
  put("content/inbox/2026-01-01-one.md", "One", OLD);
  let reads = 0;
  const read = () => reuseWhileRootsUnchanged("test-inbox", [inbox], () => { reads += 1; return fs.readFileSync(path.join(inbox, "2026-01-01-one.md"), "utf8"); });
  reuseWhileUnchanged("test-content", [at("content")], () => 0);
  read();
  watched.__doddContentWatch.roots.get(inbox)!.close(); // as one that misses it
  await pause(300);
  read();
  const before = reads;
  put(TASK, task(1, "Beside it"));
  await pause(300);
  read();
  assert.equal(reads, before, "a change beside it");
  put("content/inbox/2026-01-01-one.md", "Two");
  await shows("a change in it", () => read() === "Two");
});

test("a folder that comes later is read", async () => {
  const { reuseWhileRootsUnchanged } = await import("../lib/content-watch"), { projectNames } = await import("../lib/data/tasks");
  const dir = at("content/late"), note = path.join(dir, "note.md");
  const read = () => reuseWhileRootsUnchanged("test-late", [dir].filter((d) => fs.existsSync(d)), () => (fs.existsSync(note) ? fs.readFileSync(note, "utf8") : "none"));
  projectNames(); // content/ itself is watched, as in every page
  await pause(20);
  assert.deepEqual([read(), read()], ["none", "none"]);
  await pause(20);
  put("content/late/note.md", "One");
  await pause(300); // the watcher of content/ has told of it before anybody asks for the folder
  assert.equal(read(), "One", "a folder that wasn't there");

  fs.rmSync(dir, { recursive: true });
});

test("a folder that another one replaced is read, and what changes in it later", async () => {
  const { reuseWhileRootsUnchanged, reuseWhileUnchanged } = await import("../lib/content-watch");
  const dir = at("content/swapped"), away = at("away"), link = at("content/linked"), note = "note.md";
  const readIn = (key: string, root: string) => () => reuseWhileRootsUnchanged(key, [root], () => fs.readFileSync(path.join(root, note), "utf8"));
  put("content/swapped/note.md", "One");
  put("next/note.md", "Two");
  put("first/note.md", "One");
  put("second/note.md", "Two");
  fs.symlinkSync(at("first"), link, "junction");
  const swapped = readIn("test-swapped", dir), linked = readIn("test-linked", link);
  await pause(20);
  assert.deepEqual([swapped(), swapped(), linked(), linked()], ["One", "One", "One", "One"]);
  await pause(100);
  fs.renameSync(dir, away);
  fs.renameSync(at("next"), dir);
  fs.unlinkSync(link);
  fs.symlinkSync(at("second"), link, "junction");
  assert.deepEqual([swapped(), linked()], ["Two", "Two"]);
  await pause(100);
  put("content/swapped/note.md", "Three");
  put("second/note.md", "Three");
  await shows("a later change", () => swapped() === "Three" && linked() === "Three");
  let reads = 0;
  const kept = () => reuseWhileUnchanged("test-swapped-kept", [dir, link], () => (reads += 1));
  // Until a call reads nothing again: on a busy computer the events of the changes above may still come.
  for (let i = 0, before = -1; i < 100 && before !== reads; i++) { before = reads; kept(); await pause(50); }
  reads = 0;
  assert.deepEqual([kept() > 0, kept() > 0, reads <= 1], [true, true, true], "they are watched again, not read each time");
  for (const name of ["content/swapped", "content/linked", "away", "first", "second"]) fs.rmSync(at(name), { recursive: true, force: true });
});

test("a folder that was deleted and made again at once is read, and what changes in it later", async () => {
  const { reuseWhileRootsUnchanged } = await import("../lib/content-watch");
  const dir = at("content/again");
  const read = () => reuseWhileRootsUnchanged("test-again", [dir], () => fs.readFileSync(path.join(dir, "note.md"), "utf8"));
  put("content/again/note.md", "One");
  await pause(20);
  assert.deepEqual([read(), read()], ["One", "One"]);
  await pause(100);
  fs.rmSync(dir, { recursive: true }); // ext4 then gives its number to the new one
  put("content/again/note.md", "Two");
  await shows("the new folder", () => read() === "Two");
  await pause(300);
  read();
  put("content/again/note.md", "Three");
  await shows("a later change", () => read() === "Three");
  fs.rmSync(dir, { recursive: true });
});

test("a folder inside a watched one that was a file, was made again or was shut: later changes in it show, and it is kept again", async () => {
  const { reuseWhileRootsUnchanged } = await import("../lib/content-watch");
  const dir = at("content/outer"), inner = path.join(dir, "inner"), note = path.join(inner, "note.md");
  let reads = 0;
  const read = () => reuseWhileRootsUnchanged("test-outer", [dir], () => { reads += 1; try { return fs.readFileSync(note, "utf8"); } catch { return "none"; } });
  const later = async (what: string) => {
    put("content/outer/inner/note.md", `First ${what}`);
    await shows(what, () => read() === `First ${what}`);
    await pause(300);
    read();
    put("content/outer/inner/note.md", `Later ${what}`);
    await shows(`${what}, a later change`, () => read() === `Later ${what}`);
    await pause(100);
    read();
    const before = reads;
    assert.deepEqual([read(), read(), reads], [`Later ${what}`, `Later ${what}`, before], `${what}: not read each time`);
  };
  await later("new");
  fs.rmSync(inner, { recursive: true });
  fs.writeFileSync(inner, "");
  await shows("a file in its place", () => read() === "none");
  fs.rmSync(inner);
  await later("a folder again");
  fs.rmSync(inner, { recursive: true });
  await later("made again at once");
  if (process.platform !== "win32" && process.getuid?.() !== 0) {
    fs.chmodSync(inner, 0);
    try {
      await shows("shut", () => read() === "none");
    } finally {
      fs.chmodSync(inner, 0o755);
    }
    await shows("open again", () => read() !== "none");
    await later("open again");
  }
  fs.rmSync(dir, { recursive: true });
});

test("a file that changes just after a scan began is read again", async () => {
  const { reuseWhileRootsUnchanged } = await import("../lib/content-watch");
  const dir = at("content/inbox"), note = path.join(dir, "2026-01-01-one.md");
  for (let i = 0; i < 20; i++) {
    const read = (then = () => {}) => reuseWhileRootsUnchanged(`test-during-${i}`, [dir], () => { const text = fs.readFileSync(note, "utf8"); then(); return text; });
    read(() => put("content/inbox/2026-01-01-one.md", `During ${i}`));
    await shows("what was written during the scan", () => read() === `During ${i}`);
  }
});

test("a changed content.yaml shows without a change in content/", async () => {
  const { itemsList } = await import("../lib/scan");
  const kinds = () => itemsList().filter((i) => i.id.startsWith("inbox/")).map((i) => i.kind);
  assert.deepEqual(kinds(), ["inbox-item"]);
  const { contentModel } = await import("../lib/content-model"), model = contentModel() as unknown as { classify: { kind?: string }[] };
  put("content.yaml", JSON.stringify({ ...model, classify: model.classify.filter((rule) => rule.kind !== "inbox-item") }));
  assert.deepEqual(kinds(), []);
  fs.rmSync(at("content.yaml"));
  assert.deepEqual(kinds(), ["inbox-item"]);
});

test("the names of all sessions are read in one go", async () => {
  const { loadNames } = await import("../lib/data/names");
  const { value: found, count } = await pathsOf(() => loadNames({ q: "number 7", kind: "session", limit: 20 }));
  assert.deepEqual([found.unread, found.groups.length], [[], 1]);
  assert.equal(count("readdirSync", /^content\/tasks$/) <= 2, true, `the tasks are listed ${count("readdirSync", /^content\/tasks$/)} times`);
  const last = await loadNames({ q: `number ${NAMED - 1}`, kind: "session", limit: 5 }), first = await loadNames({ q: "number 0", kind: "session", limit: 5 });
  assert.deepEqual([last, first].map((f) => f.groups[0]!.hits.length > 0), [true, true], "the newest and the oldest");
});

test("the same letters are folded once", async () => {
  const { fold } = await import("../lib/names"), normalize = String.prototype.normalize;
  fold("Größe Ёлка Ստուգել և é");
  let calls = 0;
  String.prototype.normalize = function (this: string, form?: string) { calls += 1; return normalize.call(this, form); } as typeof normalize;
  try {
    for (let i = 0; i < 100; i++) assert.equal(fold("Größe Ёлка Ստուգել և é").text, "große елка ստուգել եվ e");
  } finally {
    String.prototype.normalize = normalize;
  }
  assert.equal(calls, 0);
});
