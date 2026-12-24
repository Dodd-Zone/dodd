// @selftest react-server
// Self-test (T-0312): what a roadmap or project page reads and what its Refresh route does.
// The pages in a browser (no request but GET, no changed file) are e2e/specs/20-page-reads.spec.mjs.
// Run: node --conditions=react-server --import tsx scripts/page-reads.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import { createRequire, registerHooks, syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";

const root = fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), "dodd-page-reads-")));
process.env.DODD_HOME = root;
delete process.env.DODD_ALLOW_REMOTE_WRITES;
delete process.env.DODD_TRUSTED_HOSTS;
delete process.env.DODD_GH_BIN;
const put = (rel: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), text);
};
const PR = "https://github.com/acme/reads/pull/1";

void (async () => {
  const feed = http.createServer((_req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ value: 7, updatedAt: "2026-12-14T08:00:00Z" }));
  });
  await new Promise<void>((resolve) => feed.listen(0, "127.0.0.1", resolve));
  const machine = (feeds: boolean) => put(".dodd/machine.yaml", feeds
    ? `version: 1\nproviders:\n  http:\n    btc: { kind: feed, url: "http://127.0.0.1:${(feed.address() as { port: number }).port}/btc", projects: [ATL], allowLoopback: true }\n`
    : "version: 1\n");
  machine(true);
  put("dodd.config.yaml", "moduleRoots: []\n");
  put("content/projects/atlas/project.yaml", "version: 1\nkey: ATL\nname: Atlas\nui:\n  widgets:\n    - { id: btc, label: Price, source: { feed: btc } }\n    - { id: again, label: Again, source: { feed: btc } }\n");
  put("content/roadmaps/reads/streams/a.yaml", `stream: a\ntitle: Work\nphases:\n  - id: "1"\n    title: Ship\n    items:\n      - { step: "1.1", title: Change, status: doing, links: ["${PR}"] }\n`);

  const { readWidget } = await import("@dodd/project-context/project-feeds");
  const { getRoadmap } = await import("@dodd/roadmaps");
  const { withPrStates, prSummary } = await import("../lib/roadmap-pr");
  const feeds = await import("../app/api/projects/[key]/feeds/route");
  const prStatus = await import("../app/api/roadmaps/pr-status/route");

  const press = (key: string, headers: Record<string, string> = { origin: "http://localhost", "sec-fetch-site": "same-origin" }) =>
    feeds.POST(new Request(`http://localhost/api/projects/${key}/feeds`, { method: "POST", headers: { host: "localhost", ...headers } }), { params: Promise.resolve({ key }) });
  const cache = path.join(root, ".dodd", "cache", "project-feeds", "ATL", "btc.json");

  // The feed Refresh: the dashboard page only, each feed once, the value cached.
  assert.equal((await press("ATL", {})).status, 403, "a caller that is not the page is refused");
  assert.equal((await press("ATL", { origin: "http://evil.test", "sec-fetch-site": "cross-site" })).status, 403);
  assert.ok(!fs.existsSync(cache), "a refused call fetched nothing");
  assert.equal((await press("NOPE")).status, 404);
  assert.deepEqual(await (await press("ATL")).json(), { updated: 1, total: 1 });
  const widget = { id: "btc", label: "Price", source: { feed: "btc" } };
  const read = readWidget(root, "ATL", widget, { keepCache: true });
  assert.ok(read.state === "ok" && read.fetchedAt, "the cached value carries when it was fetched");

  // A page view of a revoked feed shows no value and deletes nothing; Refresh drops it.
  machine(false);
  assert.deepEqual(readWidget(root, "ATL", widget, { keepCache: true }), { state: "revoked" });
  assert.ok(fs.existsSync(cache));
  assert.deepEqual(await (await press("ATL")).json(), { updated: 0, total: 1, error: "Could not refresh: btc (revoked)." });
  assert.ok(!fs.existsSync(cache));

  // Pull request states: nothing cached, then the newer of the two caches with its age.
  const view = () => withPrStates(path.join(root, ".dodd"), getRoadmap(path.join(root, "content"), path.join(root, ".dodd"), "reads")!);
  const link = () => view().roadmap.streams[0].phases[0].items[0].linkStates?.[PR];
  assert.equal(prSummary(view().prs, () => "x"), "Pull request states not checked yet");
  // The Inbound file as dodd-pack-github writes it.
  const inbound = (data: unknown) => put(".dodd/cache/github-inbound.json", JSON.stringify({ key: "github", data }));
  const row = { source: "github", type: "pr-mine", url: PR, title: "Change", meta: { repo: "acme/reads", pr: "#1", state: "OPEN", draft: false, ci: "passing", comments: 0, unresolved: 0 } };
  inbound({ cached: false, fetchedAt: "2026-12-01T00:00:00Z", rows: [{ source: "github", type: "issue", url: PR, meta: { state: "closed" } }, row] });
  assert.equal(view().prs.checkedAt, "2026-12-01T00:00:00.000Z");
  assert.deepEqual(link(), { state: "open", draft: false, checkedAt: "2026-12-01T00:00:00Z" });
  // A file that is not in that shape is ignored: the page renders, and a file without its own time never looks fresh.
  for (const data of [null, 3, { fetchedAt: "2026-12-01T00:00:00Z", rows: { 0: row } }, { rows: [row] }, { fetchedAt: "soon", rows: [row] }, { fetchedAt: "2026-12-01T00:00:00Z", rows: [null, 5, { ...row, url: 7 }, { ...row, type: {} }, { ...row, meta: null }, { ...row, meta: { state: 1 } }] }]) {
    inbound(data);
    assert.equal(prSummary(view().prs, () => "x"), "Pull request states not checked yet", JSON.stringify(data));
  }
  put(".dodd/cache/roadmap-prs.json", JSON.stringify({ [PR]: { state: 1, checkedAt: 2 }, other: null }));
  assert.equal(view().prs.known, 0, "a damaged entry was never checked");
  inbound({ cached: false, fetchedAt: "2026-12-01T00:00:00Z", rows: [row] });
  put(".dodd/cache/roadmap-prs.json", JSON.stringify({ [PR]: { state: "merged", checkedAt: "2026-12-02T00:00:00Z" } }));
  assert.equal(link()?.state, "merged", "a later check wins over the older Inbound row");
  assert.equal(prSummary(view().prs, () => "3d ago"), "Pull requests merged, checked 3d ago");
  assert.equal(prSummary({ ...view().prs, known: 40, total: 260 }, () => "just now"), "40 of 260 pull request states checked, just now");
  put(".dodd/cache/roadmap-prs.json", JSON.stringify({ [PR]: { state: "closed", checkedAt: "2026-11-01T00:00:00Z" } }));
  assert.equal(link()?.state, "open", "an older check does not");
  put(".dodd/cache/roadmap-prs.json", JSON.stringify({ [PR]: { state: "merged", checkedAt: "2026-11-01T00:00:00Z" } }));
  assert.equal(link()?.state, "merged", "merged is final, also when the Inbound file is newer");
  // A state that claims a time in the future was never checked: it would win over every later answer.
  inbound({ cached: false, fetchedAt: "2026-12-01T00:00:00Z", rows: [row] });
  put(".dodd/cache/roadmap-prs.json", JSON.stringify({ [PR]: { state: "closed", checkedAt: "2999-01-01T00:00:00Z" } }));
  assert.equal(link()?.state, "open");
  // Both readers say the same: what the store puts on the link is what the page shows.
  put(".dodd/cache/roadmap-prs.json", "{}");
  assert.deepEqual(getRoadmap(path.join(root, "content"), path.join(root, ".dodd"), "reads")!.streams[0].phases[0].items[0].linkStates?.[PR], link());

  // No gh on PATH: Refresh says so and keeps the cache.
  put(".dodd/cache/roadmap-prs.json", "{}");
  const saved = process.env.PATH;
  process.env.PATH = path.join(root, "no-bin");
  try {
    const answer = await (await prStatus.POST(new Request("http://localhost/api/roadmaps/pr-status", { method: "POST", body: JSON.stringify({ slug: "reads", force: true }) }))).json();
    assert.deepEqual(answer, { updated: 0, total: 1, failed: 1, left: 0, error: "GitHub CLI (gh) is not installed, so nothing could be checked." });
  } finally {
    process.env.PATH = saved;
  }
  assert.equal(fs.readFileSync(path.join(root, ".dodd", "cache", "roadmap-prs.json"), "utf8"), "{}");

  // A long roadmap: 26 links that always fail and 30 that answer. Every press says what it left, and the
  // failing ones do not keep the others from being reached. gh writes down each call.
  const calls = path.join(root, "calls.txt");
  put("gh.mjs", `import fs from "node:fs";\nconst n = Number(process.argv[4]);\nfs.appendFileSync(${JSON.stringify(calls)}, n + "\\n");\nif (n >= 100 && n < 200) process.exit(1);\nconsole.log(JSON.stringify({ state: "OPEN", isDraft: false }));\n`);
  process.env.DODD_GH_BIN = path.join(root, "gh.mjs");
  const url = (n: number) => `https://github.com/acme/reads/pull/${n}`;
  const roadmapOf = (slug: string, numbers: number[]) => put(`content/roadmaps/${slug}/streams/a.yaml`, `stream: a\ntitle: Work\nphases:\n  - id: "1"\n    title: Ship\n    items:\n      - { step: "1.1", title: Change, status: doing, links: [${numbers.map((n) => JSON.stringify(url(n))).join(", ")}] }\n`);
  const range = (from: number, count: number) => Array.from({ length: count }, (_, i) => from + i);
  const refresh = async (slug: string) => (await prStatus.POST(new Request("http://localhost/api/roadmaps/pr-status", { method: "POST", body: JSON.stringify({ slug, force: true }) }))).json();
  const cached = () => Object.keys(JSON.parse(fs.readFileSync(path.join(root, ".dodd", "cache", "roadmap-prs.json"), "utf8")));
  roadmapOf("long", [...range(100, 26), ...range(200, 30)]);
  roadmapOf("short", [300]);
  const first = await refresh("long");
  assert.deepEqual([first.updated, first.failed, first.left], [0, 25, 31]);
  assert.equal(first.note, "Asked about 25 pull requests, 31 left: press Refresh again.");
  const second = await refresh("long");
  assert.deepEqual([second.updated, second.failed, second.left], [24, 1, 6]);
  const third = await refresh("long");
  assert.equal(third.left, 0, "the third press reaches the last ones");
  assert.equal(third.note, undefined);
  assert.equal(cached().filter((u) => /\/2\d\d$/.test(u)).length, 30, "every one that answers has a state");

  // Two tabs share one run, and a Refresh of another roadmap at the same time loses nothing.
  put(".dodd/cache/roadmap-prs.json", "{}");
  roadmapOf("wide", range(400, 12));
  fs.writeFileSync(calls, "");
  const [one, two] = await Promise.all([refresh("wide"), refresh("wide"), refresh("short")]);
  assert.deepEqual(one, two);
  assert.equal(fs.readFileSync(calls, "utf8").trim().split("\n").length, 13, "each pull request was asked for once");
  assert.equal(cached().length, 13, "both roadmaps' states are kept");

  // A page of the kit: its heading and its list ask for the same data, which is read once per request.
  const { createElement: h } = await import("react");
  // Next's bundler gives a server file this part of next/navigation; plain Node would load the browser's.
  registerHooks({ resolve: (name, context, next) => next(name === "next/navigation" ? "next/dist/client/components/navigation.react-server.js" : name, context) });
  const { pageLoader } = await import("../lib/pages/page-view");
  const { renderToPipeableStream } = createRequire(import.meta.url)("next/dist/compiled/react-server-dom-webpack/server.node") as { renderToPipeableStream: (el: unknown, map: object) => { pipe: (to: PassThrough) => PassThrough } };
  let reads = 0;
  const load = pageLoader("reads", { rows: [] as string[] }, (scope: string) => ({ rows: [`${scope} read ${++reads}`] }));
  const Part = async ({ scope }: { scope: string }) => h("p", null, (await load(scope)).rows[0]);
  const request = async () => {
    let sent = "";
    for await (const part of renderToPipeableStream(h("div", null, h(Part, { scope: "a" }), h(Part, { scope: "a" })), {}).pipe(new PassThrough())) sent += part;
    return sent;
  };
  assert.equal((await request()).match(/a read 1/g)?.length, 2, "both parts have the one read");
  assert.match(await request(), /a read 2/, "the next request reads again");
  assert.equal(reads, 2);

  // The Roadmaps list: however many roadmaps and parts of the page there are, a request reads the task store at most once.
  put("content/tasks/T-0001-ship.md", "---\nid: T-0001\ntitle: Ship\nstatus: todo\n---\n");
  put("content/roadmaps/broken/roadmap.yaml", "title: [\n");
  const { loadRoadmapsPage } = await import("../lib/pages/roadmaps");
  const readFile = fs.readFileSync;
  let tasks = 0;
  fs.readFileSync = ((file: string, ...more: []) => {
    if (String(file).endsWith("T-0001-ship.md")) tasks += 1;
    return readFile(file, ...more);
  }) as typeof fs.readFileSync;
  syncBuiltinESMExports();
  const Names = async () => {
    const { rows, partial } = await loadRoadmapsPage();
    return h("p", null, `${rows.map((r) => r.slug).sort()} without ${partial.map((e) => e.name)}`);
  };
  const page = async () => {
    let sent = "";
    for await (const part of renderToPipeableStream(h("div", null, h(Names), h(Names)), {}).pipe(new PassThrough())) sent += part;
    return sent;
  };
  assert.equal((await page()).match(/long,reads,short,wide without broken/g)?.length, 2, "a roadmap that can't be read is named, the others stay");
  assert.equal(tasks, 1, "the first request reads the task store once");
  await page();
  assert.ok(tasks <= 2, "and the next one at most once");

  // "Mark read" and "Mark unread": the next list and the next search show it at once. The file watcher
  // can't have reported the write yet, so the save itself has to say that something changed.
  put("content/ops-runs/daily/2026-12/2026-12-01-daily.md", "---\ntitle: Daily quillfeather\ndate: 2026-12-01\nreviewed: false\n---\n\n# Daily quillfeather\n");
  const { itemsList, searchItems } = await import("../lib/scan");
  const mark = await import("../app/api/reports/read/route");
  const id = "daily/2026-12/2026-12-01-daily.md"; // a report's own id starts below ops-runs/
  const seen = () => [searchItems("quillfeather")[0]?.item, itemsList().find((i) => i.id === `ops-runs/${id}`)].map((i) => i?.reviewed);
  await new Promise((resolve) => setTimeout(resolve, 50)); // the new file's own event is over
  assert.deepEqual(seen(), [false, false]);
  for (const reviewed of [true, false]) {
    const answer = await mark.POST(new Request("http://localhost/api/reports/read", { method: "POST", body: JSON.stringify({ id, reviewed }) }));
    assert.equal(answer.status, 200);
    assert.deepEqual(seen(), [reviewed, reviewed], `marked ${reviewed ? "read" : "unread"}`);
  }

  // The Tasks list: however many parts ask, a request reads each task file once, and a broken one is a row.
  put("content/tasks/T-0001-ship.md", "---\nid: T-0001\ntitle: Ship it today\nstatus: todo\n---\n");
  put("content/tasks/T-0002-broken.md", "---\nid: T-0002\n<<<<<<< HEAD\ntitle: [\n");
  const { loadTasksPage } = await import("../lib/pages/tasks");
  const Tasks = async () => {
    const { rows, error, projects } = await loadTasksPage();
    return h("p", null, error?.reason ?? `${rows.map((t) => `${t.title}${t.broken ? " broken" : ""}`).sort()} of ${projects.length}`);
  };
  tasks = 0;
  let list = "";
  for await (const part of renderToPipeableStream(h("div", null, h(Tasks), h(Tasks)), {}).pipe(new PassThrough())) list += part;
  assert.equal(list.match(/T-0002-broken\.md broken,Ship it today of/g)?.length, 2, list);
  assert.equal(tasks, 1, "one read of the task store per request");

  // A workspace with statuses of its own, two for work in progress and no `doing`: every old link lists as many tasks as its count says.
  put("content/tasks/settings.yaml", `statuses:\n${[["todo", "open"], ["building", "active"], ["review", "active"], ["waiting", "waiting"], ["blocked", "blocked"], ["done", "closed"], ["archived", "closed"]].map(([id, category]) => `  - { id: ${id}, label: ${id}, category: ${category} }`).join("\n")}\npriorities: []\n`);
  for (const [i, status] of ["todo", "building", "review", "waiting", "blocked", "done", "archived", "unheard-of"].entries()) {
    put(`content/tasks/T-010${i}-x.md`, `---\nid: T-010${i}\ntitle: Is ${status}\nstatus: ${status}\nowner: ai\ndue: 2020-01-0${i + 1}\n---\n\n## Brief\nDo it.\n`);
  }
  const { tasksAddress } = await import("../lib/pages/tasks");
  const { tasksAt } = await import("./lib/tasks-at");
  const { selectScope, scopeHref, WORK_SCOPES } = await import("@dodd/tasks/selectors");
  const { taskStore } = await import("../lib/data/tasks");
  const all = taskStore().list().filter((t) => !t.broken);
  const { statuses } = taskStore().settings();
  assert.equal(tasksAddress(new URLSearchParams("scope=in-progress&view=list")), "/tasks?status=building,review");
  const names = (list: { title: string }[]) => list.map((t) => t.title).sort();
  for (const scope of WORK_SCOPES) assert.deepEqual(names(tasksAt(scopeHref(scope), all, "2026-12-22", [], statuses)), names(selectScope(all, scope, "2026-12-22")), scope);
  assert.equal(selectScope(all, "in-progress", "2026-12-22").length, 2);
  assert.deepEqual([names(tasksAt("/tasks?show=done", all, "2026-12-22", [], statuses)), names(tasksAt("/tasks?status=done", all, "2026-12-22", [], statuses))], [["Is archived", "Is done"], ["Is done"]]);

  // Settings that can't be used: the page says what that means for its numbers, and what to do.
  put("content/tasks/settings.yaml", "statuses: [\n");
  const said = (await loadTasksPage()).problems.map((p) => `${p.text} ${p.name}`).join();
  assert.match(said, /can't be read.*finished tasks counts as open, and numbers can be too high\. Correct content\/tasks\/settings\.yaml/);

  feed.close();
  console.log("page-reads selftest: ok");
  process.exit(0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
