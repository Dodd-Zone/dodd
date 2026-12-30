// @selftest react-server
// Self-test: what the Missions list and a mission's panel read (lib/data/missions.ts, lib/mission-checkpoints.ts, lib/pages/missions.ts), over a
// made-up workspace.
//   - whose tasks, checkpoints and last change a mission has;
//   - what the list can be searched, filtered and sorted by;
//   - every source missing, damaged and not allowed, a file and a folder: only a missing one is empty, the others are named, without a path
//     of this PC, the rest stays, and the next read after the repair is whole again;
//   - a status is not replaced by somebody who saw another one, and changing it changes one line.
// "Not allowed" is a read in a child process of this file, with ops/scripts/lib/fault-preload.mjs.
// Run: node --conditions=react-server --import tsx scripts/missions.selftest.ts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { registerHooks, syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";
import { countsTied, progressOf } from "../lib/mission-checkpoints";

const CHILD = process.env.MISSIONS_ASK === "1";
const root = CHILD ? process.env.DODD_HOME! : fs.mkdtempSync(path.join(os.tmpdir(), "dodd-missions-"));
process.env.DODD_HOME = root;
const at = (file: string) => path.join(root, "content", file);
const put = (file: string, text: string, day?: string) => {
  fs.mkdirSync(path.dirname(at(file)), { recursive: true });
  fs.writeFileSync(at(file), text);
  if (day) fs.utimesSync(at(file), new Date(`${day}T10:00:00Z`), new Date(`${day}T10:00:00Z`));
};

// Next's bundler gives a server file this part of next/navigation; plain Node would load the browser's.
registerHooks({ resolve: (name, context, next) => next(name === "next/navigation" ? "next/dist/client/components/navigation.react-server.js" : name, context) });
const load = async () => ({ ...(await import("../lib/pages/missions")), ...(await import("../lib/content-watch")) });
/** The list and the mission "payouts", read anew. */
const both = async () => {
  const { loadMissionsPage, loadMission, closeContentWatchers } = await load();
  closeContentWatchers();
  return { list: await loadMissionsPage(), one: await loadMission("payouts") };
};
type Both = Awaited<ReturnType<typeof both>>;

const mission = (fields: string) => `---\ntype: mission\n${fields}\n---\n\n# A heading\n`;
const task = (id: string, fields: string) => put(`tasks/${id}-task.md`, `---\nid: ${id}\nowner: me\ncreated: 2026-12-01T08:00:00Z\n${fields}\n---\n`);

function workspace() {
  fs.writeFileSync(path.join(root, "dodd.config.yaml"), "moduleRoots: []\n");
  put("tasks/settings.yaml", "projects:\n  - { key: ATLAS, name: Atlas, link: missions/payouts }\n  - { key: NOVA, name: Nova, aliases: [NOVAOLD] }\n");
  put("missions/payouts/README.md", mission("title: Payouts reliability\nstatus: active\nproject: ATLAS"), "2026-12-02");
  put("missions/payouts/sessions/2026-12-05-one/summary.md", "# One\n", "2026-12-05");
  for (const folder of ["2026-12-05-one", ""]) fs.utimesSync(at(`missions/payouts/sessions/${folder}`), new Date("2026-12-05T10:00:00Z"), new Date("2026-12-05T10:00:00Z"));
  put("missions/webhooks/README.md", mission("title: Webhook replay\nstatus: active"), "2026-12-04");
  put("missions/exports/README.md", mission("status: on-hold\nproject: NOVAOLD"), "2026-12-03");
  put("missions/archive/README.md", mission("title: Archive\nstatus: parked"), "2026-12-01");
  put("missions/no-readme/notes.md", "a folder is no mission yet\n");
  put("missions/_template/README.md", mission("title: Template"));
  task("T-0001", 'key: ATLAS-1\nproject: ATLAS\ntitle: Of its project\nstatus: todo\ndue: "2030-01-02"\nupdated: 2026-12-03T08:00:00Z');
  task("T-0002", 'key: NOVA-1\nproject: NOVA\ntitle: Named by a link\nstatus: doing\ndue: "2030-01-01"\nupdated: 2026-12-03T08:00:00Z\nlinks: ["[[payouts]]", "[[webhooks]]"]');
  task("T-0003", 'key: ATLAS-2\nproject: ATLAS\ntitle: Of another mission\nstatus: todo\nupdated: 2026-12-08T08:00:00Z\nlinks: ["[[webhooks]]"]');
  task("T-0004", "key: ATLAS-3\nproject: ATLAS\ntitle: Done\nstatus: done\nupdated: 2026-12-06T08:00:00Z");
  put("roadmaps/payments/README.md", "---\ntype: roadmap\ntitle: Payments 2027\n---\n");
  put("roadmaps/payments/streams/retries.yaml", `stream: retries
title: Retries and **backoff**
mission: missions/payouts
phases:
  - id: "1"
    title: Work
    items:
      - { id: a, title: Classify timeouts, status: done }
      - { id: b, title: "Retry **payouts**", task: ATLAS-1 }
      - { id: c, title: Limits per bank, status: todo, blocked_by: [b] }
      - { id: d, title: Left out, status: dropped }
`);
  put("roadmaps/payments/streams/replay.yaml", "stream: replay\ntitle: Replay\nmission: webhooks\nphases:\n  - id: \"1\"\n    title: Work\n    items:\n      - { id: a, title: First, status: done }\n");
  put("roadmaps/lone/README.md", "---\ntype: roadmap\ntitle: Lone\nmissions: [missions/exports/README.md]\n---\n");
  put("roadmaps/lone/streams/s.yaml", "stream: s\ntitle: Only\nphases:\n  - id: \"1\"\n    title: Work\n    items:\n      - { id: a, title: First, status: todo }\n");
}

const move = async (body: object) => {
  const { POST } = await import("../app/api/missions/move/route");
  const res = await POST(new Request("http://localhost/api/missions/move", { method: "POST", body: JSON.stringify({ slug: "webhooks", ...body }) }));
  return [res.status, (await res.json()).error];
};

async function child() {
  if (process.env.MISSIONS_MOVE) {
    process.stdout.write(`\n${JSON.stringify(await move({ toStatus: "complete" }))}\n`);
    return;
  }
  const log = process.env.DODD_FAULT_LOG!;
  const now = await both();
  const calls = fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n").length - 1 : 0;
  process.stdout.write(`\n${JSON.stringify({ now, next: await both(), calls })}\n`);
}
if (CHILD) child().then(() => process.exit(0), (err) => { console.error(err); process.exit(1); });
else {
  workspace();
  after(async () => {
    (await load()).closeContentWatchers();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
}
const check = (name: string, body: () => Promise<void>) => { if (!CHILD) test(name, body); };

/** What was read, without what changes from read to read. */
const plain = ({ list, one }: Both) => JSON.parse(JSON.stringify({ rows: list.rows, error: list.error, mission: { ...one, asOf: "" } }));
const names = (p: { name: string }[]) => [...new Set(p.map((x) => x.name))].sort();

check("the list and a mission, with what belongs to them", async () => {
  const { list, one } = await both();
  assert.deepEqual([list.error, list.partial, one.error, one.partial], [undefined, [], undefined, []]);
  const row = Object.fromEntries(list.rows.map((m) => [m.slug, m]));
  assert.deepEqual(Object.keys(row).sort(), ["archive", "exports", "payouts", "webhooks"], "no folder without a README, no template");
  const { steps, ...payouts } = row.payouts!;
  assert.deepEqual(payouts, { slug: "payouts", title: "Payouts reliability", status: "active", project: "ATLAS", progress: { total: 3, done: 1, running: 0, waiting: 0, blocked: 0 }, lastActivity: "2026-12-06T08:00:00.000Z" }, "a dropped step counts nowhere");
  // The row's bar counts a step that a question holds as waiting, as the panel beside it does; a closed one stays as it is.
  assert.deepEqual(progressOf(steps), row.payouts!.progress);
  const open = steps.filter((s) => s.status !== "done" && s.status !== "dropped");
  const held = (ties: string[]) => countsTied(steps, Object.fromEntries(ties.map((tie) => [tie, { waiting: [1] }])));
  assert.ok(open.every((s) => s.tie) && open.length > 0);
  assert.equal(held([open[0]!.tie!]).waiting, 1);
  assert.deepEqual(held(steps.filter((s) => s.status === "done").map((s) => s.tie!)), row.payouts!.progress);
  assert.deepEqual([row.webhooks!.lastActivity, row.webhooks!.project], ["2026-12-08T08:00:00.000Z", undefined], "the task that names it is newer than its README");
  assert.equal(row.exports!.project, "NOVA", "its file names the project as it was called before");
  assert.deepEqual([row.exports!.title, row.exports!.progress.total, row.archive!.progress.total], ["A heading", 1, 0], "a stream without a mission is of the roadmap's only one");

  assert.deepEqual(one.tasks.map((t) => [t.key, t.state.label]), [["NOVA-1", "Doing"], ["ATLAS-1", "To do"]], "by due date; one that names another mission is not of the project's");
  assert.deepEqual(one.streams.map((s) => [s.roadmap, s.roadmapTitle, s.id, s.title]), [["payments", "Payments 2027", "retries", "Retries and backoff"]]);
  assert.deepEqual(one.streams[0]!.steps.map((s) => [s.title, s.status, s.task?.key, s.waitsOn]), [
    ["Classify timeouts", "done", undefined, []], ["Retry payouts", "todo", "ATLAS-1", []], ["Limits per bank", "todo", undefined, ["Retry payouts"]], ["Left out", "dropped", undefined, []],
  ]);
  // The day of its task makes a step late, as on its roadmap.
  const { markOf } = await import("../lib/roadmap-view");
  assert.deepEqual(["2030-01-02", "2030-01-03"].map((today) => one.streams[0]!.steps.map((s) => markOf(s, today))), [["done", "todo", "todo", "dropped"], ["done", "late", "todo", "dropped"]]);
  assert.deepEqual([one.status, one.statuses, one.file], ["active", ["active", "draft", "on-hold", "complete"], "missions/payouts/README.md"]);

  const { loadMission } = await load();
  for (const gone of ["nobody", "no-readme", "../payouts", ""]) assert.equal((await loadMission(gone)).missing, true, gone || "no name");
});

check("a folder name with a space or in another alphabet, and an open step without a task", async () => {
  const slugs = ["With space", "проект"];
  for (const slug of slugs) put(`missions/${slug}/README.md`, mission("title: Odd name\nstatus: 'active '"));
  put("roadmaps/odd/README.md", "---\ntype: roadmap\ntitle: Odd\n---\n");
  put("roadmaps/odd/streams/s.yaml", "stream: s\ntitle: Odd\nmission: missions/With space\nphases:\n  - id: \"1\"\n    title: Work\n    items:\n      - { id: a, title: Open, status: todo, owner: me, due: \"2030-01-01\" }\n      - { id: b, title: Closed, status: done, owner: me, due: \"2030-01-01\" }\n      - { id: c, title: At its task, task: ATLAS-1, due: \"2030-01-01\" }\n");
  try {
    const { list } = await both();
    const { loadMission } = await load();
    const { POST } = await import("../app/api/missions/move/route");
    assert.deepEqual([list.partial, list.rows.filter((m) => slugs.includes(m.slug)).map((m) => [m.slug, m.status])], [[], slugs.map((slug) => [slug, "active"])]);
    assert.deepEqual((await loadMission("With space")).streams[0]!.steps.map((s) => [s.owner, s.due]), [["me", "2030-01-01"], [undefined, undefined], [undefined, "2030-01-02"]]);
    for (const slug of slugs) {
      const res = await POST(new Request("http://localhost/api/missions/move", { method: "POST", body: JSON.stringify({ slug, fromStatus: "active", toStatus: "complete" }) }));
      assert.deepEqual([res.status, (await loadMission(slug)).status], [200, "complete"], `${slug}: ${await res.text()}`);
    }
  } finally {
    for (const file of [...slugs.map((slug) => `missions/${slug}`), "roadmaps/odd"]) fs.rmSync(at(file), { recursive: true });
  }
});

check("what another program saved too late and couldn't be put back is named, for a mission and a note", async () => {
  put("inbox/late.md", "---\ntitle: Late\n---\n\nCall Ann.\n");
  const { PATCH } = await import("../app/api/inbox/note/route");
  await import("../app/api/missions/move/route"); // loaded before `wait` is another one: the loader waits, too
  const note = async () => {
    const res = await PATCH(new Request("http://localhost/api/inbox/note", { method: "PATCH", body: JSON.stringify({ id: "inbox/late.md", title: "Later" }) }));
    return [res.status, (await res.json()).error];
  };
  const { renameSync } = fs, { wait } = Atomics;
  for (const [file, change] of [["missions/webhooks/README.md", () => move({ toStatus: "complete" })], ["inbox/late.md", note]] as const) {
    const before = fs.readFileSync(at(file)), day = fs.statSync(at(file)).mtime;
    let n = 0;
    Atomics.wait = (() => "timed-out") as typeof wait;
    fs.renameSync = (from, to) => {
      if (String(to) === at(file) && n++) throw Object.assign(new Error("busy"), { code: "EPERM" });
      if (String(to) === at(file)) fs.appendFileSync(at(file), "Late.\n");
      renameSync(from, to);
    };
    syncBuiltinESMExports();
    try {
      const [status, said] = await change();
      assert.equal(status, 500);
      assert.match(said, /what it saved is in (README|late)\.md\..*\.old\.tmp/);
    } finally {
      Object.assign(fs, { renameSync });
      Atomics.wait = wait;
      syncBuiltinESMExports();
      const dir = path.dirname(at(file));
      for (const left of fs.readdirSync(dir)) if (left.endsWith(".old.tmp")) fs.rmSync(path.join(dir, left));
      fs.writeFileSync(at(file), before);
      fs.utimesSync(at(file), day, day);
    }
  }
  fs.rmSync(at("inbox/late.md"));
});

check("search, filters and sort", async () => {
  const { missionFields, statusMark } = await import("../lib/pages/mission-fields");
  const { matching, specOf } = await import("../lib/pages/list-spec");
  const { readFilters } = await import("../lib/filter-params");
  const { list } = await both();
  const fields = missionFields(list);
  const found = (query: string) => matching(fields, readFilters(specOf(fields), query), list.rows).map((m) => m.slug);
  assert.deepEqual(found(""), ["webhooks", "payouts"], "the active ones, the latest first");
  assert.deepEqual(found("status=all&sort=title"), ["exports", "archive", "payouts", "webhooks"]);
  assert.deepEqual(found("status=all&sort=progress"), ["webhooks", "payouts", "exports", "archive"], "one without checkpoints comes last");
  assert.deepEqual([found("status=on-hold"), found("status=parked"), found("status=nonsense")], [["exports"], ["archive"], []]);
  assert.deepEqual([found("project=ATLAS"), found("project=none&status=all"), found("q=atlas+pay")], [["payouts"], ["webhooks", "archive"], ["payouts"]]);
  assert.deepEqual(fields.status!.options.map((o) => o.label), ["All", "Draft", "Active", "On hold", "Complete", "parked"]);
  assert.deepEqual([statusMark("on-hold"), statusMark("parked")], [{ kind: "off", label: "On hold" }, { kind: "todo", label: "parked" }]);
});

check("each source missing, and damaged", async () => {
  const whole = plain(await both());
  /** Breaks a source, looks, and puts it back. */
  const broken = async (file: string, how: string | null, look: (is: Both) => void) => {
    const kept = `${root}-kept`;
    fs.cpSync(at(file), kept, { recursive: true, preserveTimestamps: true });
    fs.rmSync(at(file), { recursive: true });
    if (how !== null) put(file, how);
    const is = await both();
    assert.ok(!JSON.stringify(is).includes(path.basename(root)), "no path of this PC");
    look(is);
    fs.rmSync(at(file), { recursive: true, force: true });
    fs.cpSync(kept, at(file), { recursive: true, preserveTimestamps: true });
    fs.rmSync(kept, { recursive: true });
    assert.deepEqual(plain(await both()), whole, `${file}: whole again after the repair`);
  };
  const quiet = ({ list, one }: Both) => assert.deepEqual([list.partial, one.partial, list.error, one.error], [[], [], undefined, undefined]);
  const says = (name: string, is: Both, rows = 4) => {
    assert.deepEqual([names(is.list.partial), names(is.one.partial), is.list.rows.length], [[name], [name], rows]);
    for (const { reason } of is.list.partial) assert.match(reason, /\.$/, reason);
  };
  const BAD = "---\ntitle: [\n---\n";

  await broken("missions/payouts/README.md", null, (is) => { quiet(is); assert.deepEqual([is.list.rows.length, is.one.missing], [3, true]); });
  await broken("missions/payouts/README.md", BAD, ({ list, one }) => {
    assert.deepEqual([list.rows.length, list.partial.map((p) => [p.name, p.item])], [3, [["payouts", true]]]);
    assert.match(list.partial[0]!.reason, /^content\/missions\/payouts\/README\.md can't be read: the lines at the top .* Correct the file/);
    assert.deepEqual([one.status, one.title, one.missing, names(one.partial), one.streams.length, one.tasks.length], [null, "payouts", undefined, ["content/missions/payouts/README.md"], 1, 2], "what is known without the file stays");
  });
  await broken("missions", null, (is) => { quiet(is); assert.deepEqual([is.list.rows, is.one.missing], [[], true]); });
  await broken("missions", "a file", ({ list }) => assert.match(list.error!.reason, /^content\/missions can't be read: the system says ENOTDIR\. Check the folder/));
  await broken("missions/payouts/sessions", null, quiet);
  await broken("missions/payouts/sessions", "a file", ({ list, one }) => assert.deepEqual([names(list.partial), one.partial], [["content/missions/payouts/sessions"], []], "the panel says nothing of the sessions"));

  await broken("tasks", null, (is) => { quiet(is); assert.equal(is.one.tasks.length, 0); });
  await broken("tasks", "a file", (is) => { says("content/tasks", is); assert.match(is.list.partial[0]!.reason, /Tasks and checkpoints are missing/); });
  await broken("tasks/T-0002-task.md", BAD, (is) => { says("content/tasks/T-0002-task.md", is); assert.deepEqual(is.one.tasks.map((t) => t.key), ["ATLAS-1"]); });
  await broken("tasks/settings.yaml", null, (is) => { quiet(is); assert.deepEqual(is.one.tasks.map((t) => t.key), ["NOVA-1"], "no project says what its tasks are about"); });
  await broken("tasks/settings.yaml", "projects: [", (is) => says("content/tasks/settings.yaml", is));

  await broken("roadmaps", null, (is) => { quiet(is); assert.deepEqual(is.one.streams, []); });
  await broken("roadmaps", "a file", (is) => says("content/roadmaps", is));
  await broken("roadmaps/payments/README.md", BAD, (is) => says("content/roadmaps/payments", is));
  await broken("roadmaps/payments/streams/retries.yaml", null, (is) => { quiet(is); assert.deepEqual(is.one.streams, []); });
  await broken("roadmaps/payments/streams/retries.yaml", "phases: [", (is) => { says("Payments 2027", is); assert.match(is.list.partial[0]!.reason, /content\/roadmaps\/payments/); assert.equal(is.list.rows.find((m) => m.slug === "webhooks")!.progress.total, 1, "its other stream stays"); });
});

check("each source not allowed", async () => {
  const whole = plain(await both());
  const preload = new URL("../../../ops/scripts/lib/fault-preload.mjs", pathToFileURL(process.argv[1]!)).href;
  const log = `${root}-faults.log`;
  const ask = (op: string, file: string, times: number) => {
    fs.rmSync(log, { force: true });
    const run = spawnSync(process.execPath, ["--conditions=react-server", "--import", "tsx", "--import", preload, process.argv[1]!], {
      encoding: "utf8", env: { ...process.env, NODE_TEST_CONTEXT: "", MISSIONS_ASK: "1", DODD_FAULT_LOG: log, DODD_FAULTS: JSON.stringify([{ op, match: at(file), code: "EACCES", times }]) },
    });
    assert.equal(run.status, 0, run.stderr);
    return JSON.parse(run.stdout.trim().split("\n").at(-1)!) as { now: Both; next: Both; calls: number };
  };
  /** Refused for all of one read, and allowed again before the next, with no file changed. */
  const refused = (op: string, file: string, inList: string[], inOne: string[]) => {
    const { calls } = ask(op, file, 10_000);
    assert.ok(calls > 0, `${file}: the fault fired`);
    const { now, next } = ask(op, file, calls);
    assert.doesNotMatch(JSON.stringify([now.list.partial, now.list.error, now.one]), new RegExp(path.basename(root)), "no path of this PC");
    assert.deepEqual([names(now.list.partial), names(now.one.partial)], [inList, inOne], file);
    assert.deepEqual(plain(next), whole, `${file}: whole again when it is allowed`);
    return now;
  };
  const same = (name: string) => [[name], [name]] as const;
  const { list, one } = refused("readFileSync", "missions/payouts/README.md", ["payouts"], ["content/missions/payouts/README.md"]);
  assert.match(list.partial[0]!.reason, /can't be read: the system says EACCES\. Check the file/);
  assert.equal(one.status, null);
  assert.match(refused("readdirSync", "missions", [], []).list.error?.reason ?? "", /EACCES/);
  refused("readdirSync", "missions/payouts/sessions", ["content/missions/payouts/sessions"], []);
  refused("readdirSync", "tasks", ...same("content/tasks"));
  refused("readFileSync", "tasks/T-0002-task.md", ...same("content/tasks/T-0002-task.md"));
  refused("statSync", "tasks/settings.yaml", ...same("content/tasks/settings.yaml"));
  refused("readFileSync", "tasks/settings.yaml", ...same("content/tasks/settings.yaml"));
  refused("readdirSync", "roadmaps", ...same("content/roadmaps"));
  refused("readFileSync", "roadmaps/payments/README.md", ...same("content/roadmaps/payments"));
  refused("readFileSync", "roadmaps/payments/streams/retries.yaml", ...same("Payments 2027"));
  fs.rmSync(log, { force: true });
});

check("a status that can't be changed says why in plain words, and the file stays", async () => {
  const file = "missions/webhooks/README.md", before = fs.readFileSync(at(file), "utf8");
  const preload = new URL("../../../ops/scripts/lib/fault-preload.mjs", pathToFileURL(process.argv[1]!)).href;
  const failing = (op: string, match: string) => {
    const run = spawnSync(process.execPath, ["--conditions=react-server", "--import", "tsx", "--import", preload, process.argv[1]!], {
      encoding: "utf8", env: { ...process.env, NODE_TEST_CONTEXT: "", MISSIONS_ASK: "1", MISSIONS_MOVE: "1", DODD_FAULTS: JSON.stringify([{ op, match, code: "EPERM", times: 10_000 }]) },
    });
    assert.equal(run.status, 0, run.stderr);
    return JSON.parse(run.stdout.trim().split("\n").at(-1)!);
  };
  assert.deepEqual(failing("renameSync", at(file)), [500, "its README can't be written: the system says EPERM. Another program may be using the file. Try again in a moment."]);
  assert.deepEqual(failing("readFileSync", at(file)), [500, "content/missions/webhooks/README.md can't be read: the system says EPERM. Check the file, then retry."]);
  assert.equal(fs.readFileSync(at(file), "utf8"), before);
  put(file, "---\ntitle: [\n---\n");
  const [status, error] = await move({ toStatus: "complete" });
  assert.equal(status, 500);
  assert.match(error, /^content\/missions\/webhooks\/README\.md can't be read: the lines at the top of the file are not valid.*Correct the file, then retry\.$/);
  fs.rmSync(at(file));
  assert.deepEqual(await move({ toStatus: "complete" }), [404, "the mission is not there any more. It may have been renamed or deleted."]);
  put(file, before);
});

check("a change of status changes its line and nothing else", async () => {
  const file = "missions/webhooks/README.md", before = fs.readFileSync(at(file), "utf8");
  const moved = async (text: string) => {
    put(file, text);
    assert.deepEqual(await move({ toStatus: "complete" }), [200, undefined], text);
    return fs.readFileSync(at(file), "utf8");
  };
  const header = "type: mission\ntitle: 'Webhook: replay'\nstatus: active\ncreated: 2026-12-01\nupdated: \"2026-12-02\"\ntags: [api, \"retry\"]   # two\naliases:\n  - hooks\n";
  const whole = `---\n${header}---\n\n# A heading\n\nstatus: active\n\nNo line end`;
  for (const text of [whole, whole.replaceAll("\n", "\r\n")]) assert.equal(await moved(text), text.replace("status: active", "status: complete"));
  assert.equal(await moved("---\nstatus: active   # until the bank answers\n  # asked on Monday\ntitle: Replay\n---\n"), "---\nstatus: complete   # until the bank answers\n  # asked on Monday\ntitle: Replay\n---\n", "comments stay");
  assert.equal(await moved("---\nstatus: 'active'\n---\n"), "---\nstatus: complete\n---\n");
  assert.equal(await moved("---\ntitle: Replay\n---\n\nText\n"), "---\ntitle: Replay\nstatus: complete\n---\n\nText\n", "none before");
  assert.equal(await moved("---\ntitle: Replay\n---\n\nstatus: active\n"), "---\ntitle: Replay\nstatus: complete\n---\n\nstatus: active\n", "the same words in the text are no status");
  assert.equal(await moved("# Replay\n"), "---\nstatus: complete\n---\n# Replay\n", "no header before");
  // A key in quotes and a header in one line are not found by line: the header is written anew then, with everything it held.
  const { parseFrontmatter } = await import("../lib/frontmatter.mjs");
  for (const odd of ["---\n\"status\": active\ntitle: Replay\n---\nText\n", "---\n{ status: active, title: Replay }\n---\nText\n"]) assert.deepEqual(parseFrontmatter(await moved(odd)), { data: { status: "complete", title: "Replay" }, content: "Text\n" });
  put(file, before);
});

check("a status that somebody else changed stays", async () => {
  const status = () => /^status: (.*)$/m.exec(fs.readFileSync(at("missions/webhooks/README.md"), "utf8"))![1];
  assert.deepEqual(await move({ fromStatus: "draft", toStatus: "complete" }), [409, "it was changed elsewhere and is active now"]);
  assert.equal(status(), "active");
  assert.deepEqual([await move({ fromStatus: "active", toStatus: "on-hold" }), status()], [[200, undefined], "on-hold"]);
  assert.deepEqual([await move({ toStatus: "complete" }), status()], [[200, undefined], "complete"], "the Library's menu and scripts may leave it out");
});
