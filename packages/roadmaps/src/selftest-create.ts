// createRoadmap: run by selftest.ts, in a folder of its own.

import assert from "node:assert/strict";
import fs, { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { dirname, join } from "node:path";
import { localDate } from "@dodd/core-lib/local-date";
import { openTaskStore } from "@dodd/tasks";
import { createRoadmap, getRoadmap, listRoadmaps, updateRoadmapStep, type NewRoadmap } from "./index.ts";

export function checkCreate(root: string): void {
  const contentDir = join(root, "content");
  const stateDir = join(root, ".dodd");
  const put = (path: string, text: string) => {
    const file = join(contentDir, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
    return file;
  };
  put("tasks/settings.yaml", "projects:\n  - key: WEB\n    name: Website\n");
  put("missions/2026-01-01-launch/README.md", "---\nstatus: draft\n---\n# Launch\n");
  const task = openTaskStore({ contentDir, stateDir }).create({ title: "Draw it", status: "todo", owner: "ai" });
  const make = (plan: NewRoadmap) => createRoadmap({ contentDir, stateDir, ...plan });
  const roadmaps = join(contentDir, "roadmaps");
  const folders = () => (existsSync(roadmaps) ? readdirSync(roadmaps).sort() : []);

  const plan: NewRoadmap = {
    title: "New website: \"the big one\"",
    summary: "Out with the old.",
    project: "website",
    streams: [
      {
        id: "design",
        title: "Design",
        mission: "2026-01-01-launch",
        phases: [{ title: "First", items: [{ id: "1.10", title: "Sketch", task: task.id }, { id: "1.2", title: "Review", owner: "me", depends_on: ["1.10"] }] }],
      },
      { id: "build", title: "Build", phases: [{ id: "a", title: "A", items: [{ id: "B-1", title: "Page", depends_on: ["design:1.2", task.id] }] }] },
      { id: "later", title: "Later" },
    ],
  };
  const slug = `${localDate().slice(0, 7)}-new-website-the-big-one`;
  assert.deepEqual(make(plan), { slug, streams: ["design", "build", "later"], steps: 3 });
  assert.deepEqual(folders(), [slug], "nothing half made beside it");
  const rm = getRoadmap(contentDir, stateDir, slug)!;
  assert.deepEqual([rm.title, rm.project, rm.status, rm.error], ['New website: "the big one"', "WEB", "draft", undefined]);
  assert.deepEqual(rm.streams.map((s) => [s.id, s.error]), [["design", undefined], ["build", undefined], ["later", undefined]]);
  assert.deepEqual(rm.streams[0].phases[0].items.map((i) => [i.id, i.effectiveStatus]), [["1.10", "todo"], ["1.2", "todo"]], "ids that look like numbers stay as written");
  assert.equal(listRoadmaps(contentDir, stateDir).length, 1);
  assert.equal(updateRoadmapStep({ contentDir, stateDir, slug, streamId: "design", stepId: "1.10", status: "doing" }).updated, true);

  // Never over something that exists: a roadmap, an empty folder, a file.
  const readme = readFileSync(join(roadmaps, slug, "README.md"), "utf8");
  assert.throws(() => make(plan), /exists already/);
  assert.equal(readFileSync(join(roadmaps, slug, "README.md"), "utf8"), readme);
  mkdirSync(join(roadmaps, "empty"));
  put("roadmaps/a-file", "kept");
  for (const taken of ["empty", "a-file"]) assert.throws(() => make({ ...plan, slug: taken }), /exists already/, taken);
  assert.deepEqual(readdirSync(join(roadmaps, "empty")), []);
  assert.equal(readFileSync(join(roadmaps, "a-file"), "utf8"), "kept");

  // All or nothing.
  const before = folders();
  const one = (change: object) => ({ title: "Other", streams: [{ id: "s", title: "S" }], ...change });
  const steps = (...items: object[]) => one({ streams: [{ id: "s", title: "S" }, { id: "t", title: "T", phases: [{ title: "P", items }] }] });
  const refused: [object, RegExp][] = [
    [one({ slug: "../out" }), /is no slug/],
    [one({ slug: "con" }), /is no slug/],
    [one({ title: "Ձեռք" }), /Pass slug/],
    [one({ streams: [] }), /at least one stream/],
    [one({ streams: [{ id: "Back End", title: "S" }] }), /is no stream id/],
    [one({ streams: [{ id: "con", title: "S" }] }), /is no stream id/],
    [one({ streams: [{ id: "s", title: "S" }, { id: "s", title: "S" }] }), /two streams/],
    [one({ project: "NOPE" }), /no project NOPE.*WEB/],
    [one({ streams: [{ id: "s", title: "S", mission: "2026-nope" }] }), /no mission 2026-nope.*2026-01-01-launch/],
    [one({ streams: [{ id: "s", title: "S", phases: [{ id: "p", title: "P" }, { id: "P", title: "Q" }] }] }), /two phases/],
    [steps({ id: "a b", title: "X" }), /is no step id/],
    [steps({ id: "a", title: "X" }, { id: "A", title: "Y" }), /two steps/],
    [steps({ id: "a", title: "X", task: "T-9999" }), /no task T-9999/],
    [steps({ id: "a", title: "X", depends_on: ["nothing"] }), /depends on nothing/],
    [steps({ id: "a", title: "X", depends_on: ["a"] }), /names this step itself/],
  ];
  for (const [change, message] of refused) {
    assert.throws(() => make(change as NewRoadmap), (e: Error) => /^Nothing was written/.test(e.message) && message.test(e.message), String(message));
    assert.deepEqual(folders(), before, String(message));
  }

  // A missions folder that can't be read is said in words, without a machine path. A file in its place can't be
  // read on any system.
  const sealed = join(root, "sealed");
  mkdirSync(join(sealed, "content"), { recursive: true });
  writeFileSync(join(sealed, "content", "missions"), "a file\n");
  assert.throws(
    () => createRoadmap({ contentDir: join(sealed, "content"), stateDir: join(sealed, ".dodd"), title: "Other", streams: [{ id: "s", title: "S", mission: "2026-nope" }] }),
    (e: Error) => /^Nothing was written: the missions can't be read \([A-Z]+\)/.test(e.message) && !e.message.includes(sealed),
  );

  // One roadmap write at a time: where the lock can't be taken, nothing is made. A file in the place of its folder
  // stops that on any system.
  const locked = join(root, "locked");
  mkdirSync(join(locked, ".dodd"), { recursive: true });
  writeFileSync(join(locked, ".dodd", "run"), "a file\n");
  assert.throws(() => createRoadmap({ contentDir: join(locked, "content"), stateDir: join(locked, ".dodd"), ...(one({}) as NewRoadmap) }), /roadmap write lock can't be taken/);
  assert.ok(!existsSync(join(locked, "content", "roadmaps")));

  // What was written is read back before it is moved into place: a file that reads wrong stops the whole roadmap.
  const read = fs.readFileSync;
  fs.readFileSync = ((path: fs.PathOrFileDescriptor, ...rest: unknown[]) =>
    String(path).includes("_new-") && String(path).endsWith("roadmap.yaml") ? "streams: [\n" : (read as (...a: unknown[]) => unknown)(path, ...rest)) as typeof fs.readFileSync;
  syncBuiltinESMExports();
  try {
    assert.throws(() => make(one({}) as NewRoadmap), /^Error: Nothing was written: it would not read back/);
  } finally {
    fs.readFileSync = read;
    syncBuiltinESMExports();
  }
  assert.deepEqual(folders(), before);

  // A stream's mission is stored as its folder is spelled.
  make(one({ slug: "spelled", streams: [{ id: "s", title: "S", mission: "2026-01-01-LAUNCH" }] }) as NewRoadmap);
  assert.match(readFileSync(join(roadmaps, "spelled", "streams", "s.yaml"), "utf8"), /mission: 2026-01-01-launch\n/);

  // A move that is refused for a moment is tried again, and the folder has the usual rights.
  const move = fs.renameSync;
  let refusals = 2;
  fs.renameSync = ((from: fs.PathLike, to: fs.PathLike) => {
    if (String(to).endsWith("for-a-moment") && refusals-- > 0) throw Object.assign(new Error("held"), { code: "EPERM" });
    move(from, to);
  }) as typeof fs.renameSync;
  syncBuiltinESMExports();
  try {
    make(one({ slug: "for-a-moment" }) as NewRoadmap);
  } finally {
    fs.renameSync = move;
    syncBuiltinESMExports();
  }
  assert.equal(statSync(join(roadmaps, "for-a-moment")).mode, statSync(join(roadmaps, "empty")).mode);

  // A roadmaps folder that can't be used is said in words, without a machine path.
  const flat = join(root, "flat");
  mkdirSync(join(flat, "content"), { recursive: true });
  writeFileSync(join(flat, "content", "roadmaps"), "a file\n");
  assert.throws(
    () => createRoadmap({ contentDir: join(flat, "content"), stateDir: join(flat, ".dodd"), ...(one({}) as NewRoadmap) }),
    (e: Error) => /^Nothing was written: .*content\/roadmaps.*\([A-Z]+\)/.test(e.message) && !e.message.includes(flat),
  );

  // With a damaged settings file a project is not guessed at.
  const now = folders();
  put("tasks/settings.yaml", "projects: [\n");
  assert.throws(() => make(one({ project: "WEB" }) as NewRoadmap), /^Error: Nothing was written: the projects can't be read/);
  assert.deepEqual(folders(), now);
}
