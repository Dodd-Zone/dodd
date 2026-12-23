// @selftest react-server
// Self-test: when something last happened in a mission (lib/mission-activity.ts), and that Missions, the page of a project and the Projects list
// give the same time for it, before and after every file and folder got a new date, as in a fresh checkout or a copy.
// Run: node --conditions=react-server --import tsx scripts/mission-activity.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-mission-activity-"));
Object.assign(process.env, { DODD_HOME: root, DODD_SCHEDULER: "0" });
// Next's bundler gives a server file this part of next/navigation; plain Node would load the browser's.
registerHooks({ resolve: (name, context, next) => next(name === "next/navigation" ? "next/dist/client/components/navigation.react-server.js" : name, context) });

const put = (rel: string, text: string, when: string) => {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  fs.utimesSync(file, new Date(when), new Date(when));
};
/** Gives every file and folder this date. */
const redate = (dir: string, when: Date) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, e.name);
    if (e.isDirectory()) redate(file, when);
    fs.utimesSync(file, when, when);
  }
};
after(async () => {
  (await import("../lib/content-watch")).closeContentWatchers();
  // The projects ask the shared counter, which opens the run history. Windows deletes no folder with an open file in it.
  (await import("../lib/jobs")).getJobsService().close();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

test("a file's time counts only up to the end of the day it was recorded for", async () => {
  const { lastActivityOf, loggedAt, recordedAt } = await import("../lib/mission-activity");
  const at = Date.parse;
  const logged = (folder: string, mtime: string, zone = "UTC") => new Date(loggedAt(folder, at(mtime), zone)).toISOString();
  assert.equal(logged("2026-12-05-one", "2026-12-05T10:00:00Z"), "2026-12-05T10:00:00.000Z", "written that day: its own time");
  assert.equal(logged("2026-12-05-one", "2026-12-20T10:00:00Z"), "2026-12-05T23:59:59.000Z", "a later date of the file is a copy or an edit");
  assert.equal(logged("2026-12-05-one", "2026-12-20T10:00:00Z", "Asia/Yerevan"), "2026-12-05T19:59:59.000Z", "the day is the workspace's");
  assert.equal(logged("2026-12-05-one", "2026-12-05T21:00:00Z", "America/New_York"), "2026-12-05T21:00:00.000Z");
  assert.equal(logged("2099-01-01-one", "2026-12-20T10:00:00Z"), "2026-12-20T10:00:00.000Z", "never later than the file");
  for (const name of ["review", "2026-13-40-odd", "2026-12-0512"]) assert.equal(logged(name, "2026-12-20T10:00:00Z"), "2026-12-20T10:00:00.000Z", `${name}: no day, so the file's time is all there is`);

  const recorded = (slug: string, data: object) => new Date(recordedAt({ slug, data: { ...data }, mtime: at("2026-12-20T10:00:00Z") }, "UTC")).toISOString().slice(0, 10);
  assert.equal(recorded("2026-12-01-a", {}), "2026-12-01");
  assert.equal(recorded("2026-12-01-a", { created: "2026-12-01", updated: "2026-12-07" }), "2026-12-07", "the latest one");
  assert.equal(recorded("a", { started: new Date("2026-12-03T00:00:00Z") }), "2026-12-03", "a date without quotes");
  const inYerevan = (updated: unknown) => new Date(recordedAt({ slug: "a", data: { updated }, mtime: at("2026-12-20T10:00:00Z") }, "Asia/Yerevan")).toISOString();
  for (const value of ["2026-12-07T01:30:00+04:00", new Date("2026-12-07T01:30:00+04:00"), "2026-12-07", new Date("2026-12-07")]) assert.equal(inYerevan(value), "2026-12-07T19:59:59.000Z", `${String(value)}: the workspace's day, however it was written`);
  assert.equal(recorded("a", { created: "{{DATE}}", date: 5 }), "2026-12-20", "none that can be used");

  assert.equal(lastActivityOf(5, [3, 9], [{ updated: "1970-01-01T00:00:00.007Z" }, { updated: "soon" }]), 9);
  assert.equal(lastActivityOf(5, [], []), 5);
});

test("the same time on every page, also after a fresh checkout", async () => {
  const mission = (slug: string, header: string, when: string) => put(`content/missions/${slug}/README.md`, `---\ntype: mission\nstatus: active\nproject: AA\n${header}---\n\n# ${slug}\n`, when);
  put("dodd.config.yaml", "moduleRoots: []\n", "2026-12-01T08:00:00Z");
  put("content/projects/atlas/project.yaml", "version: 1\nkey: AA\nname: Atlas\n", "2026-12-01T08:00:00Z");
  put("content/projects/nova/project.yaml", "version: 1\nkey: BB\nname: Nova\n", "2026-12-01T08:00:00Z");
  mission("by-task", 'created: "2026-12-01"\n', "2026-12-01T08:00:00Z");
  mission("2026-12-02-by-session", "", "2026-12-02T08:00:00Z");
  put("content/missions/2026-12-02-by-session/sessions/2026-12-05-one/summary.md", "# One\n", "2026-12-05T08:00:00Z");
  mission("by-itself", "created: 2026-12-03\n", "2026-12-03T08:00:00Z");
  // A time with an offset, without quotes: a YAML reader may give a text or a date.
  // December 6 or 7, by the workspace's zone; no other mission has either day.
  mission("by-time", "updated: 2026-12-07T01:30:00+04:00\n", "2026-12-07T08:00:00Z");
  // A folder without a README is no mission, but a task that names it is not of its project's own mission.
  put("content/tasks/settings.yaml", "projects:\n  - { key: BB, name: Nova, link: missions/by-itself }\n", "2026-12-01T08:00:00Z");
  put("content/missions/no-readme/notes.md", "Notes\n", "2026-12-01T08:00:00Z");
  put("content/tasks/T-0002-task.md", '---\nid: T-0002\ntitle: Elsewhere\nstatus: todo\nowner: me\nproject: BB\ncreated: 2026-12-01T08:00:00Z\nupdated: 2026-12-10T08:00:00Z\nlinks: ["[[no-readme]]"]\n---\n', "2026-12-10T08:00:00Z");
  // A copy deeper in a session's folder is not its log.
  put("content/missions/2026-12-02-by-session/sessions/2026-12-05-one/2026-12-09-old/summary.md", "# Old\n", "2026-12-09T08:00:00Z");
  // The task is another project's, and names the mission.
  put("content/tasks/T-0001-task.md", '---\nid: T-0001\ntitle: Work\nstatus: todo\nowner: me\nproject: BB\ncreated: 2026-12-01T08:00:00Z\nupdated: 2026-12-08T08:00:00Z\nlinks: ["[[by-task]]"]\n---\n', "2026-12-08T08:00:00Z");

  const { loadMissionsPage } = await import("../lib/pages/missions");
  const { loadProjectMissions, loadProjectFacts } = await import("../lib/pages/project");
  const { closeContentWatchers } = await import("../lib/content-watch");
  const read = async () => {
    closeContentWatchers();
    const list = await loadMissionsPage(), tab = await loadProjectMissions("AA"), facts = await loadProjectFacts("AA");
    assert.deepEqual([list.error, list.partial, tab.error, tab.partial], [undefined, [], undefined, []]);
    const times = Object.fromEntries(list.rows.map((m) => [m.slug, m.lastActivity]));
    assert.deepEqual(Object.fromEntries(tab.rows.map((m) => [m.slug, new Date(m.lastActivity).toISOString()])), times, "Missions and the project's page");
    assert.equal(new Date(facts.lastActivity!).toISOString(), Object.values(times).sort().at(-1), "the project is as recent as its latest mission");
    return { times, order: tab.rows.map((m) => m.slug) };
  };
  const before = await read();
  assert.deepEqual(before.times, { "by-task": "2026-12-08T08:00:00.000Z", "2026-12-02-by-session": "2026-12-05T08:00:00.000Z", "by-itself": "2026-12-03T08:00:00.000Z", "by-time": before.times["by-time"] });
  assert.ok(before.times["by-time"]! <= "2026-12-07T08:00:00.000Z");
  assert.deepEqual(before.order, ["by-task", "by-time", "2026-12-02-by-session", "by-itself"]);

  redate(path.join(root, "content"), new Date("2026-12-20T08:00:00Z"));
  const fresh = await read();
  assert.deepEqual(fresh.order, before.order, "sorted as before");
  const { dateInZone } = await import("../lib/zone-time");
  const { workspaceTimeZone } = await import("../lib/data/tasks");
  const days = Object.fromEntries(Object.entries(fresh.times).map(([slug, t]) => [slug, dateInZone(t, workspaceTimeZone())]));
  assert.deepEqual(days, { "by-task": "2026-12-08", "2026-12-02-by-session": "2026-12-05", "by-itself": "2026-12-03", "by-time": dateInZone("2026-12-06T21:30:00Z", workspaceTimeZone()) }, "and still on their own days");
});
