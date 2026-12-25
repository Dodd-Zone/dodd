// @selftest react-server
// Self-test: what the Library reads and writes (lib/pages/library.ts and the routes it calls), over a made-up workspace.
//   - every document once, with its own project or that of its mission, and only what a row needs;
//   - what can't be read is named, without a path of this PC, and the rest stays; opening writes nothing;
//   - "Mark all read" marks the reports it is given and no others, and a report keeps its age.
// Run: node --conditions=react-server --import tsx scripts/library-read.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-library-read-")));
process.env.DODD_HOME = root;
after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
const at = (id: string) => path.join(root, "content", ...id.split("/"));
const put = (id: string, header: string, body = "Text.") => {
  fs.mkdirSync(path.dirname(at(id)), { recursive: true });
  fs.writeFileSync(at(id), header ? `---\n${header}\n---\n\n${body}\n` : body);
  fs.utimesSync(at(id), new Date("2026-12-10T08:00:00Z"), new Date("2026-12-10T08:00:00Z"));
};
const files = () => fs.readdirSync(root, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => { const f = path.join(e.parentPath, e.name); return [f, fs.statSync(f).mtimeMs]; });

fs.writeFileSync(path.join(root, "dodd.config.yaml"), "moduleRoots: []\n");
put("missions/2026-12-01-audit/README.md", "type: mission\ntitle: Audit\nstatus: active\nproject: ATLAS");
put("missions/2026-12-01-audit/sessions/2026-12-02-first/summary.md", "title: First session");
put("missions/2026-12-02-done/README.md", "type: mission\ntitle: Done\nstatus: complete");
for (const day of ["01", "02", "03"]) put(`ops-runs/health/2026-12/2026-12-${day}-health.md`, `title: Health ${day}\nreviewed: ${day === "01"}\ntags: [Daily]`, day === "03" ? "The zanzibar check." : "Text.");
put("inbox/2026-12-05-note.md", "type: inbox\ntitle: A note");
// The owner calls "doing" something else, and has a status of their own.
put("tasks/settings.yaml", "", ["statuses:", ...[["todo", "To do", "open"], ["doing", "In my hands", "active"], ["check", "To check", "waiting"], ["done", "Done", "closed"]].map(([id, label, category]) => `  - { id: ${id}, label: ${label}, category: ${category} }`)].join("\n"));
const TASKS = [["done", "", { kind: "done", label: "Done" }], ["doing", "", { kind: "running", label: "In my hands" }], ["check", "", { kind: "waiting", label: "To check" }], ["todo", "", { kind: "todo", label: "To do" }], ["todo", "\ndue: 2026-12-01", { kind: "late", label: "Overdue", word: "To do" }]] as const;
TASKS.forEach(([status, more], i) => put(`tasks/T-000${i + 1}-one.md`, `id: T-000${i + 1}\ntitle: Task ${i + 1}\nstatus: ${status}\nowner: me${more}`));
const report = (day: string) => `ops-runs/health/2026-12/2026-12-${day}-health.md`;

test("the Library is read once and as it is", async () => {
  registerHooks({ resolve: (name, context, next) => next(name === "next/navigation" ? "next/dist/client/components/navigation.react-server.js" : name, context) });
  const { loadLibraryPage } = await import("../lib/pages/library");
  const before = files();
  const read = await loadLibraryPage();
  assert.deepEqual([files(), read.partial, read.headers, read.error], [before, [], [], undefined]);
  const by = Object.fromEntries(read.rows.map((r) => [r.title, r]));
  // The core's own job prompts are documents, too.
  const own = (rows: { id: string }[]) => rows.filter((r) => !r.id.startsWith("modules/")).length;
  assert.equal(own(read.rows), 7 + TASKS.length);
  assert.deepEqual(TASKS.map((_, i) => by[`Task ${i + 1}`]!.state), TASKS.map(([, , state]) => state), "a task has the words of the task settings, as on the page Tasks");
  assert.equal(by.Audit!.state, undefined);
  const { loadDocument } = await import("../lib/pages/document");
  for (const [i, [status, , state]] of TASKS.entries()) {
    const open = await loadDocument(`tasks/T-000${i + 1}-one.md`);
    assert.deepEqual([open.status, open.state], [status, state], "and the open one says the same");
  }
  assert.equal(by["First session"]!.project, "ATLAS", "a session has the project of its mission");
  assert.deepEqual([by.Audit!.status, by.Audit!.slug, by.Done!.project], ["active", "2026-12-01-audit", undefined]);
  assert.deepEqual([by["Health 01"]!.reviewed, by["Health 02"]!.reviewed, by.Audit!.reviewed], [true, false, undefined], "only a report is read or not");
  assert.deepEqual(by["Health 01"]!.tags, ["daily"]);
  assert.deepEqual([read.active, read.counts.unread, read.counts.active], ["active", 2, 1]);
  assert.ok(!JSON.stringify(read.rows).includes("Text."), "a row has no text of the document");

  // A header that can't be read: the document is listed all the same. A folder that can't: it is named, and Retry reads it again.
  put("missions/2026-12-03-broken/README.md", "type: mission\ntitle: Ledger: with a colon");
  put("vault", "", "a file, where a folder should be");
  await new Promise((resolve) => setTimeout(resolve, 100));
  const { bumpContentGeneration } = await import("../lib/content-watch");
  bumpContentGeneration();
  const half = await loadLibraryPage();
  assert.equal(own(half.rows), 8 + TASKS.length);
  assert.deepEqual([half.headers.map((p) => p.name), half.partial.map((p) => p.name)], [["2026-12-03-broken"], ["Vault"]], "a folder is called as in Health");
  assert.match(half.partial[0]!.reason, /^content\/vault: The folder can't be read/);
  assert.match(half.headers[0]!.reason, /^content\/missions\/2026-12-03-broken\/README\.md: the lines between the two "---" at the top aren't valid YAML \(.+\)\.$/);
  for (const { reason } of [...half.headers, ...half.partial]) assert.ok(reason && !reason.includes(root) && !reason.includes("\n"), reason);
  // A document nobody may read is named by its short name (Windows has no such rights).
  if (process.platform !== "win32" && process.getuid?.() !== 0) {
    put("missions/2026-12-04-locked/README.md", "type: mission\ntitle: Locked");
    const locked = path.join(root, "content/missions/2026-12-04-locked/README.md");
    fs.chmodSync(locked, 0);
    bumpContentGeneration();
    const named = (await loadLibraryPage()).partial.find((p) => p.item);
    assert.deepEqual([named?.name, named?.reason], ["2026-12-04-locked", "content/missions/2026-12-04-locked/README.md: The file can't be read"]);
    fs.rmSync(path.dirname(locked), { recursive: true });
    bumpContentGeneration();
    await loadLibraryPage();
  }
  // As long as something can't be read the scan is kept all the same, for this page and every other. Retry reads again.
  const { POST } = await import("../app/api/library/events/route");
  await new Promise((resolve) => setTimeout(resolve, 200));
  await loadLibraryPage();
  const readdir = fs.readdirSync;
  let walked = 0;
  fs.readdirSync = ((...args: Parameters<typeof readdir>) => { walked += 1; return readdir(...args); }) as typeof readdir;
  try {
    assert.deepEqual([(await loadLibraryPage()).partial.length, walked], [1, 0], "nothing changed, nothing is walked");
    assert.equal(POST().status, 204);
    await new Promise((resolve) => setTimeout(resolve, 2));
    fs.rmSync(at("vault"));
    assert.deepEqual((await loadLibraryPage()).partial, [], "Retry finds what can be read again");
    assert.ok(walked > 0);
  } finally {
    fs.readdirSync = readdir;
  }
});

test("a task whose file is damaged says so, and not the status that still stands in it", async () => {
  const { loadLibraryPage } = await import("../lib/pages/library");
  const { loadDocument } = await import("../lib/pages/document");
  // Its fields are whole, but it holds zero bytes, as after a power cut: Tasks doesn't trust it.
  const id = "tasks/T-0009-damaged.md";
  put(id, "id: T-0009\ntitle: Damaged\nstatus: doing\nowner: me", "Text.\0\0");
  await new Promise((resolve) => setTimeout(resolve, 200));
  try {
    const row = (await loadLibraryPage()).rows.find((r) => r.id === id)!;
    const open = await loadDocument(id);
    for (const d of [row, open]) assert.deepEqual([d.status, d.state], [undefined, { kind: "unknown", label: "File can't be read" }]);
    const { searchItems } = await import("../lib/scan");
    assert.deepEqual(searchItems("status:doing").map((r) => r.item.id), ["tasks/T-0002-one.md"], "nor does the search find it by that status");
  } finally {
    fs.rmSync(at(id));
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
});

test("without a task the folder of the tasks is not read again either", async () => {
  const { taskStates } = await import("../lib/pages/library");
  const kept = TASKS.map((_, i) => at(`tasks/T-000${i + 1}-one.md`)).map((file) => [file, fs.readFileSync(file)] as const);
  for (const [file] of kept) fs.rmSync(file);
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(taskStates().size, 0);
  const readdir = fs.readdirSync;
  let walked = 0;
  fs.readdirSync = ((...args: Parameters<typeof readdir>) => { walked += 1; return readdir(...args); }) as typeof readdir;
  try {
    assert.deepEqual([taskStates().size, walked], [0, 0]);
  } finally {
    fs.readdirSync = readdir;
    for (const [file, text] of kept) fs.writeFileSync(file, text);
  }
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(taskStates().size, TASKS.length, "a new one is seen");
});

test("marking and searching", async () => {
  const bulk = await import("../app/api/bulk-read/route");
  const search = await import("../app/api/search/route");
  const post = async (body: object) => {
    const r = await bulk.POST(new Request("http://localhost/api/bulk-read", { method: "POST", body: JSON.stringify(body) }));
    return [r.status, await r.json()];
  };
  assert.equal((await post({}))[0], 400);
  const age = fs.statSync(at(report("02"))).mtimeMs;
  assert.deepEqual(await post({ ids: [report("02"), report("01"), "missions/2026-12-02-done/README.md", "ops-runs/../../dodd.config.yaml"] }), [200, { marked: 1, failed: [] }]);
  const reviewed = (day: string) => /^reviewed: (\w+)$/m.exec(fs.readFileSync(at(report(day)), "utf8"))![1];
  assert.deepEqual(["01", "02", "03"].map(reviewed), ["true", "true", "false"], "only the ones that were named");
  const { loadLibraryPage } = await import("../lib/pages/library");
  assert.equal((await loadLibraryPage()).rows.find((r) => r.id === report("02"))!.reviewed, true, "the next list shows it at once");
  assert.ok(Math.abs(fs.statSync(at(report("02"))).mtimeMs - age) <= 1000, "to be read does not make a report newer");
  assert.deepEqual(await post({ upToDate: "2026-12-31" }), [200, { marked: 1, failed: [] }]);

  const ids = await (await search.GET(new Request("http://localhost/api/search?only=ids&q=zanzibar"))).json();
  assert.deepEqual(ids, { query: "zanzibar", ids: [report("03")] });

  // A report that fails the rule of api/reports/read is not written: it is in `failed`, and the others are marked.
  // Here one resolves to a place outside the reports folder, as a listing that is out of date could name it.
  put(report("04"), "title: Health 04\nreviewed: false");
  put(report("05"), "title: Health 05\nreviewed: false");
  (await import("../lib/content-watch")).bumpContentGeneration();
  const real = fs.realpathSync;
  fs.realpathSync = ((p: string) => (p === at(report("04")) ? path.join(os.tmpdir(), "elsewhere.md") : real(p))) as typeof real;
  try {
    assert.deepEqual(await post({ ids: [report("04"), report("05")] }), [200, { marked: 1, failed: [report("04").replace("ops-runs/", "")] }]);
  } finally {
    fs.realpathSync = real;
  }
  assert.deepEqual(["04", "05"].map(reviewed), ["false", "true"]);
});

test("the event stream says that a document changed", async () => {
  const { GET } = await import("../app/api/library/events/route");
  const stop = new AbortController();
  const reader = GET(new Request("http://localhost/api/library/events", { signal: stop.signal })).body!.getReader();
  const next = async () => new TextDecoder().decode((await reader.read()).value);
  assert.match(await next(), /connected/);
  fs.writeFileSync(at("inbox/other.txt"), "not a document");
  put("inbox/2026-12-06-new.md", "type: inbox\ntitle: New");
  assert.match(await next(), /^data: \d+\n\n$/);
  // The task settings say how a status is called.
  const settings = fs.readFileSync(at("tasks/settings.yaml"), "utf8");
  await new Promise((resolve) => setTimeout(resolve, 300));
  fs.writeFileSync(at("tasks/settings.yaml"), settings.replace("In my hands", "In work"));
  assert.match(await next(), /^data: \d+\n\n$/);
  stop.abort();
  assert.equal((await reader.read()).done, true);
});
