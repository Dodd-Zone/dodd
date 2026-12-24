// @selftest react-server
// Self-test: what a person reads when the system does not let Dodd write a task (lib/data/read-error.ts, app/api/tasks/).
//   - creating, changing, deleting and restoring a task, restoring a note and saving the task settings: a sentence with what to do, no code and
//     no path of this computer, and the file is as it was;
//   - what a store says in words of its own stays.
// Run: node --conditions=react-server --import tsx scripts/task-unwritten.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { draftOf, saveOf } from "../components/tasks/settings/draft";
import { cantWrite, writeError } from "../lib/data/read-error";
import type { LoadedSettings } from "../lib/tasks-client";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-task-unwritten-")));
process.env.DODD_HOME = root;
delete process.env.DODD_TRUSTED_HOSTS;
after(async () => {
  (await import("../lib/content-watch")).closeContentWatchers();
  fs.rmSync(root, { recursive: true, force: true });
});
const at = (file: string) => path.join(root, file);
const put = (file: string, text: string) => { fs.mkdirSync(path.dirname(at(file)), { recursive: true }); fs.writeFileSync(at(file), text); };
const task = (n: number) => `---\nid: T-000${n}\ntitle: There\nstatus: todo\nowner: me\ncreated: 2026-12-01T08:00:00Z\nupdated: 2026-12-01T08:00:00.000Z\n---\n`;

/** While `fn` runs, the system refuses to write or move anything in content/. */
async function refused<T>(code: string, fn: () => Promise<T>): Promise<T> {
  const { openSync, renameSync } = fs;
  const no = (file: unknown) => {
    if (String(file).startsWith(at("content"))) throw Object.assign(new Error(`${code}: refused, open '${String(file)}'`), { code });
  };
  fs.openSync = ((file: fs.PathLike, flags: fs.OpenMode, mode?: fs.Mode) => {
    if (typeof flags === "string" && /[wax+]/.test(flags)) no(file);
    return openSync(file, flags, mode);
  }) as typeof fs.openSync;
  fs.renameSync = (from, to) => { no(to); renameSync(from, to); };
  syncBuiltinESMExports();
  try {
    return await fn();
  } finally {
    Object.assign(fs, { openSync, renameSync });
    syncBuiltinESMExports();
  }
}

test("each reason has its words and what to do", () => {
  const said = (code?: string) => cantWrite("The task's file", Object.assign(new Error("no"), { code }));
  const folder = "Check that its folder can be written to, then try again.";
  assert.deepEqual(["EACCES", "EPERM", "EROFS", "ENOSPC", "EBUSY", "EWEIRD", undefined].map(said), [
    `The task's file can't be written now: Dodd isn't allowed to write there. ${folder}`,
    `The task's file can't be written now: Dodd isn't allowed to write there. ${folder}`,
    `The task's file can't be written now: the folder can only be read. ${folder}`,
    "The task's file can't be written now: the disk is full. Free some space, then try again.",
    "The task's file can't be written now: another program uses the file. Try again in a moment.",
    "The task's file can't be written now. Try again.",
    "The task's file can't be written now. Try again.",
  ]);
  assert.equal(writeError("The task's file", new Error("The store's own words.")), "The store's own words.");
});

test("a task, a note and the settings that can't be written say so in words, and nothing changes", async () => {
  put("dodd.config.yaml", "moduleRoots: []\n");
  put("content/tasks/settings.yaml", "projects:\n  - { key: ATLAS, name: Atlas }\n");
  put("content/tasks/T-0001-there.md", task(1));
  put("content/tasks/T-0002-there.md", task(2));
  put("content/inbox/a-note.md", "---\nkind: braindump\n---\nA note.\n");
  const [tasks, one, trash, settings] = await Promise.all([import("../app/api/tasks/route"), import("../app/api/tasks/[id]/route"), import("../app/api/tasks/trash/route"), import("../app/api/tasks/settings/route")]);
  const { trashNote } = await import("@dodd/tasks");
  const req = (method: string, body: unknown) => new Request("http://localhost:38472/api/tasks", { method, headers: { host: "localhost:38472", origin: "http://localhost:38472" }, body: JSON.stringify(body) });
  const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
  assert.equal((await one.DELETE(req("DELETE", {}), ctx("T-0002"))).status, 200);
  const note = trashNote(at("content"), "inbox/a-note.md");
  const form = (await (await settings.GET()).json()).settings as LoadedSettings;
  const changed = saveOf(form, { ...draftOf(form), defaultProject: "ATLAS" }).settings;

  const inContent = () => fs.readdirSync(at("content"), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name)).sort().map((f) => [f, fs.readFileSync(f, "utf8")]);
  const before = inContent();
  const answers = await refused("EACCES", async () => {
    const said = async (res: Response) => [res.status, (await res.json()).error];
    return {
      create: await said(await tasks.POST(req("POST", { title: "New" }))),
      change: await said(await one.PATCH(req("PATCH", { title: "Other" }), ctx("T-0001"))),
      delete: await said(await one.DELETE(req("DELETE", {}), ctx("T-0001"))),
      restore: await said(await trash.POST(req("POST", { kind: "task", id: "T-0002" }))),
      "restore a note": await said(await trash.POST(req("POST", { kind: "note", id: note }))),
      settings: await said(await settings.PUT(req("PUT", { settings: changed, ifMtime: form.mtime, ifIdentity: form.identityRevision }))),
    };
  });
  const why = "now: Dodd isn't allowed to write there. Check that its folder can be written to, then try again.";
  assert.deepEqual(answers, {
    create: [500, `The task's file can't be written ${why}`],
    change: [500, `The task's file can't be written ${why}`],
    delete: [500, `The task's file can't be moved to the trash ${why}`],
    restore: [409, `The task's file can't be moved out of the trash ${why}`],
    "restore a note": [409, `The note's file can't be moved out of the trash ${why}`],
    settings: [500, `The file of the task settings can't be written ${why}`],
  });
  assert.deepEqual(inContent(), before);
});
