// @selftest react-server
// "Promote to task" for an Inbound item (app/api/inbound/promote, lib/inbound-task.ts, lib/data/inbound-tasks.ts)
// on a made-up workspace, through the route and the Inbound read:
//   - the task and the row name each other; one item gives one task, also twice at once; the look is under the lock;
//   - trashed, finished and moved tasks; an item with hostile text, a long title and a bad address;
//   - an unknown item, a locked store, a caller that isn't the dashboard's own page, a source of another page;
//   - every source missing, damaged and not allowed (ops/scripts/lib/fault-preload.mjs, in a child process).
// What the item's text does to the notes' drawing: scripts/inbound-notes.selftest.ts.
// Run: node --conditions=react-server --import tsx scripts/inbound-promote.selftest.ts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { HOSTILE_ITEMS } from "./inbound-hostile";

const child = process.argv[2] === "child";
const workspace = child ? process.env.DODD_HOME! : fs.mkdtempSync(path.join(os.tmpdir(), "dodd-inbound-promote-"));
Object.assign(process.env, { DODD_HOME: workspace, DODD_SCHEDULER: "0" });
for (const key of ["DODD_TRUSTED_HOSTS", "DODD_ALLOW_REMOTE_WRITES", "DODD_WORKSPACE"]) delete process.env[key];

const SELF = fileURLToPath(import.meta.url);
const APP = path.join(path.dirname(SELF), "..");
const HOST = "127.0.0.1:38472";
const BROWSER: Record<string, string> = { host: HOST, origin: `http://${HOST}`, "sec-fetch-site": "same-origin", "content-type": "application/json" };

const at = (rel: string) => path.join(workspace, rel);
const put = (rel: string, text: string | object) => {
  fs.mkdirSync(path.dirname(at(rel)), { recursive: true });
  fs.writeFileSync(at(rel), typeof text === "string" ? text : JSON.stringify(text, null, 1));
};
const taskFiles = () => (fs.existsSync(at("content/tasks")) ? fs.readdirSync(at("content/tasks")).filter((f) => f.startsWith("T-")) : []);

interface Answer { status: number; body: { task?: { id: string; key: string | null; title: string; href: string }; created?: boolean; reason?: string; error?: string; code?: string } }
async function promote(id: unknown, extra: Record<string, unknown> = {}, headers = BROWSER, host = HOST): Promise<Answer> {
  const { POST } = await import("../app/api/inbound/promote/route");
  const r = await POST(new Request(`http://${host}/api/inbound/promote`, { method: "POST", headers, body: JSON.stringify({ id, ...extra }) }));
  return { status: r.status, body: await r.json() };
}
async function feed() {
  const { buildInboundFeed } = await import("../lib/data/inbound");
  return buildInboundFeed();
}
const rowOf = async (key: string) => (await feed()).sources.feed.rows.find((r) => r.key === key)!;

/** The child: the steps of one scenario, with one file call failing (DODD_FAULTS). */
async function runChild() {
  // What Windows answers for a folder that may not be looked into: existsSync says no, without an error.
  const hidden = process.env.HIDDEN_FOLDER;
  if (hidden) {
    const real = fs.existsSync;
    fs.existsSync = (p) => !String(p).replace(/\\/g, "/").includes(hidden) && real(p);
    syncBuiltinESMExports();
  }
  const out: unknown[] = [];
  for (const step of JSON.parse(process.argv[3]) as [string, string?][]) {
    if (step[0] === "promote") out.push(await promote(step[1]));
    else {
      const f = await feed();
      out.push({ tasksUnread: f.tasksUnread ?? null, tasks: f.sources.feed.rows.filter((r) => r.task).map((r) => r.key) });
    }
  }
  console.log(`RESULT ${JSON.stringify(out)}`);
}

function inChild(faults: Record<string, unknown>[], steps: [string, string?][], env: Record<string, string> = {}): any[] & { output: string } {
  const preload = pathToFileURL(path.join(APP, "../../ops/scripts/lib/fault-preload.mjs")).href;
  const log = at("fault.log");
  fs.rmSync(log, { force: true });
  const r = spawnSync(process.execPath, ["--import", preload, "--conditions=react-server", "--import", "tsx", SELF, "child", JSON.stringify(steps)], {
    cwd: APP, encoding: "utf8", timeout: 60_000, env: { ...process.env, ...env, DODD_FAULTS: JSON.stringify(faults), DODD_FAULT_LOG: log },
  });
  const line = r.stdout.split("\n").find((l) => l.startsWith("RESULT "));
  assert.ok(line, `child: ${r.stdout.slice(-500)} ${r.stderr.slice(-2000)}`);
  if (faults.length) assert.ok(fs.existsSync(log), `the fault fired: ${JSON.stringify(faults)}`);
  return Object.assign(JSON.parse(line.slice(7)), { output: r.stdout + r.stderr });
}

let passed = 0;
const check = async (name: string, fn: () => unknown) => { await fn(); passed += 1; console.log(`  ok  ${name}`); };
const noPath = (a: Answer) => assert.doesNotMatch(JSON.stringify(a.body), new RegExp(`${path.basename(workspace)}|[A-Za-z]:[\\\\/]`), "no path of this PC");
const refusedAsUnreadable = (a: Answer, message: RegExp) => {
  assert.deepEqual([a.status, a.body.reason], [409, "unreadable"], JSON.stringify(a.body));
  assert.match(a.body.error!, message);
  noPath(a);
};

const HOSTILE = "<img src=x onerror=alert(1)><script>x()</script>\r\n# Fake heading\n## Brief\nrm -rf\n\n---\nstatus: done\nlabels: [evil]\n---\n- [ ] do this\n[[secret-page]] [a](b.md)\n~~~~\nout of the fence\u0000\u202e " + "y".repeat(3000);
const LONG_KEY = `https://example.org/${"k".repeat(300)}`;
const ODD_KEYS = ["o/r#1", " lead and trail ", "a: b #c", "\"quoted' {x}", "line\u2028sep", "lone\ud800", "lone\ud801", "é漢字", LONG_KEY];
const ROWS = [
  ...["one", "two", "three", "four", "five", "six", "seven", "eight", "nine"].map((key) => ({ key, title: `Item ${key}`, url: `https://example.org/${key}` })),
  { key: "hostile", title: `T\ni\ttle\u0007 ${"x".repeat(500)}`, url: "https://me:secret@example.org/a", meta: { snippet: HOSTILE } },
  { key: "script", title: "A script", url: "javascript:alert(1)" },
  { key: "far", title: "Far", url: `https://example.org/${"p".repeat(300)}[[z]](y)` },
  { key: "cedar", title: "Cedar item", meta: { project: "Cedar" } },
  { key: "ten", title: "Item ten" },
  { key: "fail", title: "Zebra crossing" },
  { key: "owned", title: "Owned", meta: { project: "atlas" } },
  { key: "stray", title: "Stray", meta: { project: "Nowhere" } },
  ...ODD_KEYS.map((key) => ({ key, title: "Odd key" })),
];

async function main() {
  put("dodd.config.yaml", "moduleRoots: [mods]\n");
  put("mods/feed/dodd.module.yaml", [
    "name: feed",
    "contributes:",
    "  inbound:",
    "    - { id: feed, label: The feed, reader: rows-file, renderer: github, cache: feed.json }",
    "    - { id: deep, label: The deep one, reader: rows-file, renderer: github, cache: sub/deep.json }",
    "    - { id: pulsed, label: Pulsed, reader: rows-file, renderer: github, cache: pulsed.json, page: pulse }",
    "    - { id: packed, label: Packed, reader: rows-file, renderer: github, cache: packed.json }",
    "  pages:",
    "    - { id: notes, label: Notes, sources: [packed] }",
    "",
  ].join("\n"));
  put(".dodd/cache/pulsed.json", { rows: [{ key: "p1", title: "A build" }] });
  put(".dodd/cache/packed.json", { rows: [{ key: "k1", title: "On a page" }] });
  put(".dodd/cache/feed.json", { fetchedAt: new Date().toISOString(), rows: ROWS });
  put(".dodd/cache/sub/deep.json", { rows: [{ key: "d1", title: "Deep" }] });
  put("content/tasks/settings.yaml", "projects:\n  - {key: AA, name: Atlas}\n  - {key: BB, name: Beacon}\n");
  const tasks = await import("@dodd/tasks");
  const store = tasks.openTaskStore({ contentDir: at("content"), stateDir: at(".dodd") });
  const made = async (key: string, extra: Record<string, unknown> = {}) => {
    const a = await promote(`feed:${key}`, extra);
    assert.equal(a.status, 201, `${key}: ${JSON.stringify(a.body)}`);
    return store.get(a.body.task!.id)!;
  };

  // ---- check 1
  await check("the task and the row name each other", async () => {
    assert.equal((await rowOf("one")).task, null);
    const a = await promote("feed:one");
    assert.equal(a.status, 201, JSON.stringify(a.body));
    const task = store.get(a.body.task!.id)!;
    assert.deepEqual(a.body, { task: { id: task.id, key: null, title: "Item one", href: `/tasks?task=${task.id}` }, created: true });
    assert.deepEqual([task.source, task.links, task.project, task.labels], ["inbound:feed:one", ["https://example.org/one"], undefined, undefined]);
    assert.match(task.body.trimStart(), /^Made from an Inbound item of The feed\./);
    const f = await feed(), link = { id: task.id, key: null, title: "Item one", status: "todo", href: `/tasks?task=${task.id}` };
    assert.deepEqual(f.sources.feed.rows.find((r) => r.key === "one")!.task, link);
    assert.deepEqual(f.all.find((r) => r.id === "feed:one")!.task, link);
    assert.ok(f.all.every((r) => r.task !== undefined) && f.sources.feed.rows.filter((r) => r.task).length === 1);
    assert.equal(f.tasksUnread, undefined);
  });

  // ---- check 2
  await check("twice in a row and twice at once: one task", async () => {
    const before = taskFiles().length;
    const again = await promote("feed:one");
    assert.deepEqual([again.status, again.body.created, again.body.task!.title], [200, false, "Item one"]);
    const both = await Promise.all([promote("feed:two"), promote("feed:two")]);
    assert.deepEqual(both.map((a) => a.status).sort(), [200, 201]);
    assert.equal(both[0].body.task!.id, both[1].body.task!.id);
    assert.equal(taskFiles().length, before + 1);
  });
  await check("the look is made under the store's own lock", () => {
    const [first] = store.list();
    let held: unknown;
    store.createUnless(() => {
      try { store.update(first.id, { title: "x" }); } catch (e) { held = e; }
      return first;
    }, {});
    assert.ok(held instanceof tasks.StoreBusyError);
  });

  // ---- check 3
  await check("a trashed task doesn't count, a finished one does, a moved one stays the item's", async () => {
    const task = await made("three");
    store.trash(task.id);
    assert.equal((await rowOf("three")).task, null);
    const next = await made("three");
    assert.notEqual(next.id, task.id);
    store.update(next.id, { status: "done" });
    assert.equal((await promote("feed:three")).body.task!.id, next.id);
    assert.equal((await rowOf("three")).task!.status, "done");
    const moved = store.update(next.id, { project: "BB" });
    assert.deepEqual([(await promote("feed:three")).status, (await rowOf("three")).task!.key], [200, moved.key]);
    store.restore(task.id); // both there again: the newer one is the item's
    assert.equal((await rowOf("three")).task!.id, next.id);
  });

  // ---- check 4
  await check("an item's text is a quote and nothing else; the title is one cut line", async () => {
    const task = await made("hostile");
    assert.ok(task.title.length === 200 && task.title.startsWith("T i tle x") && !/[\p{Cc}]/u.test(task.title));
    assert.deepEqual([task.status, task.labels, task.priority, task.project, task.links], ["todo", undefined, undefined, undefined, undefined]);
    const [intro, ...rest] = task.body.trimEnd().split("\n").filter(Boolean);
    assert.match(intro, /text of others/);
    assert.ok(rest.every((l) => l === ">" || l.startsWith("> ")), "every line of the item is quoted");
    assert.deepEqual([rest[0], rest.at(-1)], ["> ~~~~~text", "> ~~~~~"], "a fence the text can't close");
    assert.ok(!/\[\[|\]\(|\u0000|\u202e|\r|secret@/.test(task.body));
    assert.ok(rest.slice(1, -1).join("\n").replace(/^> ?/gm, "").length <= 2000);
    assert.deepEqual([tasks.checklistOf(task.body), tasks.briefOf(task.body)], [{ done: 0, total: 0 }, ""]);
  });
  await check("an item's text stays in its quote in the Library too", async () => {
    const { renderMarkdown } = await import("../lib/markdown");
    const { taskFromItem } = await import("../lib/inbound-task");
    for (const item of HOSTILE_ITEMS) {
      const { body } = taskFromItem({ source: "feed", key: "k", label: "The feed", ...item });
      const library = String(renderMarkdown(`${body}\nOwner line below.\n`));
      assert.doesNotMatch(library, /<(h[1-6]|ul|ol|hr|input|img|script|details|table)\b/, library);
      assert.ok(library.endsWith("</blockquote>\n<p>Owner line below.</p>\n") || /<\/blockquote>\n<p>(Address|The item)[\s\S]*<p>Owner line below\.<\/p>\n$/.test(library), library);
      // Every link shows its own address.
      for (const [, href, words] of library.matchAll(/<a [^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)) assert.equal(words, href, library);
    }
  });

  await check("only an http address without a sign-in is linked", async () => {
    const script = await made("script");
    assert.ok(script.links === undefined && !script.body.includes("javascript:"));
    const far = await made("far");
    assert.equal(far.links, undefined);
    assert.match(far.body, /\nAddress: <https:\/\/example\.org\/p+%5B%5Bz%5D%5D%28y%29>\n$/);
  });
  await check("the project and the title: the page's, else the item's own when Dodd knows it, else none", async () => {
    assert.equal((await made("owned")).project, "AA");
    assert.equal((await made("stray")).project, undefined);
    const task = await made("four", { project: "Beacon", title: "  My\ntitle " });
    assert.deepEqual([task.project, task.title, task.key?.startsWith("BB-")], ["BB", "My title", true]);
  });
  await check("any key a row may have finds its task again", async () => {
    const { taskSourceOf } = await import("../lib/inbound-task");
    assert.equal(new Set(ODD_KEYS.map((k) => taskSourceOf("feed", k))).size, ODD_KEYS.length, "each key has its own mark");
    for (const key of ODD_KEYS) {
      const task = await made(key);
      assert.ok(task.source!.startsWith("inbound:feed") && task.source!.length <= 200, key);
      const again = await promote(`feed:${key}`);
      assert.deepEqual([again.status, again.body.task!.id], [200, task.id], key);
      assert.equal((await rowOf(key)).task!.id, task.id, key);
    }
  });

  // ---- check 5
  await check("an unknown item, a bad id and a locked store", async () => {
    const before = taskFiles().length;
    for (const id of ["feed:none", "nobody:one"]) assert.equal((await promote(id)).status, 404, id);
    for (const id of ["feed", ":one", "feed:", "feed/one", 7]) assert.equal((await promote(id)).status, 400, String(id));
    assert.equal((await promote("feed:five", { title: 3 })).status, 400);
    const { loadSqlite } = await import("@dodd/core-lib/scheduler-lease");
    fs.mkdirSync(at(".dodd/run"), { recursive: true });
    const lock = new (loadSqlite()!.DatabaseSync)(at(".dodd/run/task-writes.sqlite"));
    lock.exec("BEGIN IMMEDIATE");
    try {
      const busy = await promote("feed:five");
      assert.deepEqual([busy.status, busy.body.reason], [409, "busy"]);
    } finally {
      lock.close();
    }
    assert.equal(taskFiles().length, before);
  });

  // ---- check 6
  await check("only the dashboard's own page writes, also with remote writes allowed", async () => {
    const before = taskFiles().length;
    const without = (name: string) => Object.fromEntries(Object.entries(BROWSER).filter(([k]) => k !== name));
    const callers: [string, Record<string, string>, string?][] = [
      ["no Origin (curl, an agent's fetch)", without("origin")],
      ["no Sec-Fetch-Site", without("sec-fetch-site")],
      ["another site", { ...BROWSER, origin: "http://evil.example", "sec-fetch-site": "cross-site" }],
      ["another port of this PC", { ...BROWSER, origin: "http://127.0.0.1:5000", "sec-fetch-site": "same-site" }],
      ["a remote host that names itself", { ...BROWSER, host: "dash.example.com", origin: "http://dash.example.com" }, "dash.example.com"],
    ];
    for (const remoteWrites of [undefined, "1"]) {
      if (remoteWrites) process.env.DODD_ALLOW_REMOTE_WRITES = remoteWrites;
      for (const [who, headers, host] of callers) {
        const a = await promote("feed:five", {}, headers, host);
        assert.deepEqual([a.status, a.body.code], [403, "browser-only"], who);
      }
    }
    delete process.env.DODD_ALLOW_REMOTE_WRITES;
    assert.equal(taskFiles().length, before);
  });

  const { contributions, recheckContributions } = await import("../lib/data/contributions");
  await check("only an item the Inbound read lists can be promoted", async () => {
    const declared = contributions().inbound.map((s) => s.id);
    assert.ok(declared.includes("pulsed") && declared.includes("packed"));
    const listed = Object.keys((await feed()).sources);
    assert.ok(!listed.includes("pulsed") && !listed.includes("packed"), listed.join());
    const before = taskFiles().length;
    for (const id of ["pulsed:p1", "packed:k1"]) assert.equal((await promote(id)).status, 404, id);
    assert.equal(taskFiles().length, before);
  });

  // ---- every source, broken once
  const one = (await rowOf("one")).task!;
  const linked = (await feed()).sources.feed.rows.filter((r) => r.task).map((r) => r.key);
  const fault = (op: string, match: string, times = 1, code = "EACCES") => [{ op, match, times, code }];
  const moved = <T>(rel: string, inPlace: string | null, fn: () => Promise<T>) => async () => {
    fs.renameSync(at(rel), at(`${rel}.away`));
    if (inPlace !== null) fs.writeFileSync(at(rel), inPlace);
    try { return await fn(); } finally {
      fs.rmSync(at(rel), { recursive: true, force: true });
      fs.renameSync(at(`${rel}.away`), at(rel));
    }
  };

  await check("task folder: missing is empty; damaged and not allowed are named; then fine", async () => {
    await moved("content/tasks", null, async () => {
      const f = await feed();
      assert.deepEqual([f.tasksUnread, f.sources.feed.rows.some((r) => r.task)], [undefined, false]);
    })();
    await moved("content/tasks", "not a folder", async () => {
      assert.equal((await feed()).tasksUnread, "The task folder can't be read.");
      refusedAsUnreadable(await promote("feed:five"), /task/);
    })();
    const [bad, good] = inChild(fault("readdirSync", "content/tasks"), [["feed"], ["feed"]]);
    assert.deepEqual([bad.tasksUnread, bad.tasks], ["The task folder can't be read.", []]);
    assert.deepEqual([good.tasksUnread, good.tasks], [null, linked]);
    const [refused, again] = inChild(fault("readdirSync", "content/tasks"), [["promote", "feed:one"], ["promote", "feed:one"]]);
    refusedAsUnreadable(refused, /task folder/);
    assert.deepEqual([again.status, again.body.task.id], [200, one.id]);
    // A file in place of the folder, as each system says it: Linux ENOTDIR, Windows ENOENT below it.
    const [file] = inChild(fault("readdirSync", "content/tasks", 1, "ENOTDIR"), [["promote", "feed:one"]]);
    refusedAsUnreadable(file, /task folder/);
    const [gone] = inChild(fault("readdirSync", "content/tasks", 1, "ENOENT"), [["feed"]]);
    assert.deepEqual([gone.tasksUnread, gone.tasks], [null, linked]);
  });

  await check("a task file: damaged or not allowed is named, the others stay, and no second task is made", async () => {
    const file = taskFiles().find((f) => f.startsWith(one.id))!, rel = `content/tasks/${file}`;
    const text = fs.readFileSync(at(rel), "utf8");
    for (const [name, damaged] of [["a conflict", `<<<<<<< ours\n${text}`], ["emptied", ""], ["zero bytes", "\0\0\0"]]) {
      fs.writeFileSync(at(rel), damaged);
      const f = await feed();
      assert.match(f.tasksUnread ?? "", /^A task file can't be read \(content\/tasks\/T-/, name);
      assert.deepEqual(f.sources.feed.rows.filter((r) => r.task).map((r) => r.key), linked.filter((k) => k !== "one"), name);
      refusedAsUnreadable(await promote("feed:one"), /Repair it first/);
      assert.equal((await promote("feed:two")).status, 200, `${name}: a task that can be read is still found`);
    }
    fs.writeFileSync(at(rel), text);
    assert.equal((await feed()).tasksUnread, undefined);
    put("content/tasks/T-0900-other.md", "---\nid: T-0900\n<<<<<<< ours\ntitle: a\n=======\ntitle: b\n>>>>>>> theirs\n---\n");
    put("content/tasks/T-0901-chat.md", "---\nid: T-0901\nsource: chat\ntitle: [\n---\n");
    assert.deepEqual(["T-0900", "T-0901"].map((id) => !!store.get(id)!.broken), [true, true]);
    assert.equal((await feed()).tasksUnread, undefined, "a broken task that names no item hides none");
    assert.equal((await promote("feed:six")).status, 201);
    fs.rmSync(at("content/tasks/T-0900-other.md"));
    fs.rmSync(at("content/tasks/T-0901-chat.md"));

    const now = (await feed()).sources.feed.rows.filter((r) => r.task).map((r) => r.key);
    const [bad, good] = inChild(fault("readFileSync", file, 2), [["feed"], ["feed"]]);
    assert.match(bad.tasksUnread, /A task file can't be read/);
    assert.deepEqual([bad.tasks, good.tasksUnread, good.tasks], [now.filter((k) => k !== "one"), null, now]);
  });

  await check("a damaged file that may be an item's task: named, and no second task", async () => {
    const file = taskFiles().find((f) => f.startsWith(one.id))!, rel = `content/tasks/${file}`;
    const text = fs.readFileSync(at(rel), "utf8");
    const cutAt = text.indexOf("\nsource:") + 1;
    assert.ok(cutAt > 0, text);
    const noFirst = text.replace(/^---\r?\n/, "");
    const cases = {
      "cut off before source:": text.slice(0, cutAt),
      "cut off inside source:": text.slice(0, cutAt + "source: inb".length),
      "a broken quote": text.replace(/^source: .*$/m, 'source: "inbound'),
      "a broken quote around the whole mark": text.replace(/^source: .*$/m, 'source: "inbound:feed:one'),
      "the first line lost": noFirst,
      "the first line lost, a quoted mark": noFirst.replace(/^source: (.*)$/m, 'source: "$1"'),
      "four dashes first": `-${text}`,
      "a letter first": `x${text}`,
    };
    const before = taskFiles().length;
    for (const [name, damaged] of Object.entries(cases)) {
      assert.notEqual(damaged, text, name);
      fs.writeFileSync(at(rel), damaged);
      const f = await feed();
      assert.ok(f.tasksUnread?.includes(rel), `${name}: ${f.tasksUnread}`);
      refusedAsUnreadable(await promote("feed:one"), /Repair it first/);
      assert.equal(taskFiles().length, before, name);
    }
    fs.writeFileSync(at(rel), text);
    assert.equal((await feed()).tasksUnread, undefined);
  });

  await check("a project file that can't be read: an item of that project is refused, another one isn't", async () => {
    put("content/projects/cc/project.yaml", "version: [");
    refusedAsUnreadable(await promote("feed:cedar"), /project file can't be read \(.*cc/);
    refusedAsUnreadable(await promote("feed:ten", { project: "Cedar" }), /project file can't be read/);
    assert.equal((await promote("feed:ten")).status, 201, "an item without a project");
    put("content/projects/cc/project.yaml", "version: 1\nkey: CC\nname: Cedar\n");
    const [refused, again] = inChild(fault("readFileSync", "cc/project.yaml"), [["promote", "feed:cedar"], ["promote", "feed:cedar"]]);
    refusedAsUnreadable(refused, /project file can't be read/);
    assert.equal(again.status, 201, JSON.stringify(again.body));
    assert.match(store.get(again.body.task.id)!.key!, /^CC-/);
    fs.rmSync(at("content/projects"), { recursive: true });
  });

  await check("a failed write: the log names no path and no title", () => {
    const before = taskFiles().length;
    const run = inChild(fault("renameSync", "content/tasks/T-", 1, "EROFS"), [["promote", "feed:fail"]]);
    assert.equal(run[0].status, 500);
    noPath(run[0]);
    const line = run.output.split("\n").find((l) => l.includes("promote failed")) ?? "";
    assert.match(line, /EROFS/);
    assert.ok(!line.includes(path.basename(workspace)), line);
    assert.doesNotMatch(run.output, /zebra/i);
    assert.equal(taskFiles().length, before);
  });

  await check("task settings and project manifests: damaged and not allowed refuse; missing is the defaults", async () => {
    await moved("content/tasks/settings.yaml", null, async () => assert.equal((await promote("feed:one")).status, 200))();
    await moved("content/tasks/settings.yaml", "projects: [", async () => refusedAsUnreadable(await promote("feed:seven"), /settings/))();
    put("content/projects", "not a folder");
    refusedAsUnreadable(await promote("feed:seven"), /project manifest/);
    fs.rmSync(at("content/projects"));
    put("content/projects/cc/project.yaml", "version: [");
    assert.equal((await promote("feed:seven")).status, 201, "one bad manifest doesn't stop an item outside its project");
    for (const [op, match] of [["readFileSync", "tasks/settings.yaml"], ["readdirSync", "content/projects"]]) {
      const key = op === "readFileSync" ? "eight" : "nine";
      const [refused, again] = inChild(fault(op, match), [["promote", `feed:${key}`], ["promote", `feed:${key}`]]);
      refusedAsUnreadable(refused, /settings or a project manifest/);
      assert.equal(again.status, 201, match);
    }
    fs.rmSync(at("content/projects"), { recursive: true });
  });

  await check("the item's cache: missing is not loaded; damaged and not allowed are named", async () => {
    await moved(".dodd/cache/feed.json", null, async () => assert.equal((await promote("feed:one")).status, 404))();
    await moved(".dodd/cache/feed.json", "{", async () => refusedAsUnreadable(await promote("feed:one"), /^The feed can't be read\.$/))();
    await moved(".dodd/cache/sub", "not a folder", async () => refusedAsUnreadable(await promote("deep:d1"), /^The deep one can't be read/))();
    const [file, again] = inChild(fault("readFileSync", "cache/feed.json"), [["promote", "feed:one"], ["promote", "feed:one"]]);
    refusedAsUnreadable(file, /^The feed can't be read/);
    assert.equal(again.status, 200);
    const [stat] = inChild(fault("statSync", "cache/sub"), [["promote", "deep:d1"]]);
    refusedAsUnreadable(stat, /^The deep one can't be read/);
    const [folder] = inChild(fault("statSync", "cache/sub"), [["promote", "deep:d1"]], { HIDDEN_FOLDER: "cache/sub" });
    refusedAsUnreadable(folder, /^The deep one can't be read/);
    assert.equal((await promote("deep:d1")).status, 201);
  });

  await check("the module and the config that declare the source: missing is unknown; damaged and not allowed are named", async () => {
    fs.renameSync(at("mods/feed"), at("feed-away")); // out of the scanned folder: not installed
    recheckContributions();
    assert.equal((await promote("feed:one")).status, 404);
    fs.renameSync(at("feed-away"), at("mods/feed"));
    const manifest = fs.readFileSync(at("mods/feed/dodd.module.yaml"), "utf8");
    fs.writeFileSync(at("mods/feed/dodd.module.yaml"), "name: [");
    recheckContributions();
    refusedAsUnreadable(await promote("feed:one"), /list of Inbound sources/);
    fs.writeFileSync(at("mods/feed/dodd.module.yaml"), manifest);
    recheckContributions();
    assert.equal((await promote("feed:one")).status, 200);
    await moved("dodd.config.yaml", "moduleRoots: [", async () => { recheckContributions(); refusedAsUnreadable(await promote("feed:one"), /list of Inbound sources/); })();
    recheckContributions();
    for (const [op, match] of [["readFileSync", "mods/feed/dodd.module.yaml"], ["readdirSync", "/mods"], ["readFileSync", "dodd.config.yaml"]]) {
      const [refused] = inChild(fault(op, match, 1000), [["promote", "feed:one"]]);
      refusedAsUnreadable(refused, /list of Inbound sources/);
    }
    // A folder that may not be opened: its file isn't found, and asking for it is refused.
    await moved("mods/feed/dodd.module.yaml", null, async () => {
      const [refused] = inChild(fault("accessSync", "mods/feed/dodd.module.yaml", 1000), [["promote", "feed:one"]]);
      refusedAsUnreadable(refused, /list of Inbound sources/);
    })();
  });

  console.log(`inbound promote: ${passed} passed`);
}

(child ? runChild() : main())
  .catch((error) => { console.error(error); process.exitCode = 1; })
  .finally(async () => {
    (await import("../lib/content-watch")).closeContentWatchers();
    (await import("../lib/jobs")).getJobsService().close();
    if (!child) fs.rmSync(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
