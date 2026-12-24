// @selftest slow
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import next from "next";
import { CONTRACT_PACK_ID, installContractPack, installSiblingPack, writeMachineFile } from "../../../packages/core-lib/src/fixtures/contract-pack-fixture.mjs";

const GITHUB_PACK = "fx-github";
const BROKEN_PACK = "fx-broken-feed";
const HUNG_PACK = "fx-hung-feed";
const HOSTED_PACK = "fx-hosted-feed";
const REVIEW_KEY = "fixture/project#17";
const ROUTINE_KEY = "fixture/project#18";
const REVIEW_URL = "https://example.invalid/reviews/17?title=fix%20docs&mode=open";
const REVIEW_AT = "2026-01-01T00:00:00Z";
const FOLLOW_UP_FILTER = "review + follow-up&next";
const BOOKMARK = "/inbound?tab=github&filter=review";

if (process.argv[2]) {
  try {
    process.exit(await run(process.argv[2]));
  } catch (error) {
    console.error(error);
    process.exit(1);
  }
}

const fx = installContractPack("dodd-pack-routes-");
const held = installSiblingPack(fx.ws, "fx-held", "1.0.0");
const manifest = path.join(held.dir, "dodd.pack.yaml");
fs.writeFileSync(manifest, fs.readFileSync(manifest, "utf8").replace(">=0.41.0 <1.0.0", ">=999.0.0"));
writeConfig(fx.ws);
fs.writeFileSync(path.join(fx.moduleDir, "dodd.module.yaml"), `name: fx-notes
contributes:
  inbound:
    - { id: fx-feed, label: Fixture feed, reader: rows-file, renderer: github, cache: fx-feed.json, producer: notes-digest }
    - { id: fx-tc, label: Old TeamCity, reader: teamcity-builds, cache: ci/teamcity.json, renderer: ci-tree }
  overview:
    - { id: fx-ci, tile: ci-health, title: Fixture CI, cache: fx-feed.json }
  pages:
    - { id: notes, label: Notes, sources: [fx-feed] }
`);
const cache = path.join(fx.ws, ".dodd", "cache");
fs.mkdirSync(cache, { recursive: true });
fs.writeFileSync(path.join(cache, "fx-feed.json"), JSON.stringify({ fetchedAt: new Date().toISOString(), rows: [] }));
writeMachineFile(fx.ws, `version: 1\npackOverrides:\n  ${CONTRACT_PACK_ID}: { enabled: false }\n`);

try {
  const result = spawnSync(process.execPath, [process.argv[1], fx.ws], { stdio: "inherit" });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  fx.cleanup();
}

// Reuse a production build only when it is newer than every tracked file in the
// repository (CI and release --prepare build first), so a stale local .next can
// never stand in for the current dashboard. Anything uncertain falls back to dev.
function currentProductionBuild() {
  const buildId = path.join(process.cwd(), ".next", "BUILD_ID");
  if (process.env.DODD_PACK_ROUTES_DEV === "1" || !fs.existsSync(buildId)) return false;
  const built = fs.statSync(buildId).mtimeMs;
  // Tracked files plus untracked, not ignored ones: a new source file also makes the build stale.
  const listed = spawnSync("git", ["ls-files", "-z", "--full-name", "--cached", "--others", "--exclude-standard", "--", ":/"], { encoding: "utf8", windowsHide: true });
  if (listed.status !== 0) return false;
  const top = spawnSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8", windowsHide: true });
  if (top.status !== 0) return false;
  const root = top.stdout.trim();
  for (const file of listed.stdout.split("\0")) {
    if (!file) continue;
    let stat;
    // A tracked file that is gone (deleted since the build) also makes the build stale.
    try { stat = fs.statSync(path.join(root, file)); } catch { return false; }
    if (stat.mtimeMs > built) return false;
  }
  return true;
}

async function run(workspace) {
  const reuseProd = currentProductionBuild();
  console.log(reuseProd ? "pack-routes: reusing the current production build in .next" : "pack-routes: running next dev (no current production build)");
  Object.assign(process.env, {
    DODD_HOME: workspace,
    DODD_SCHEDULER: "0",
    DODD_MCP_HTTP: "0",
    DODD_MCP_BRIDGE: "0",
    DODD_NO_BROWSER: "1",
    DODD_WIDGET: "0",
    HOME: workspace,
    USERPROFILE: workspace,
    DODD_DIST_DIR: reuseProd ? ".next" : ".next-ui",
    NEXT_TELEMETRY_DISABLED: "1",
  });
  // An empty activation baseline, so Review counts only what this test is about (Review has its own paused item before one: scripts/activation-page.selftest.ts).
  (await import("@dodd/activation")).approveCurrentGroups(workspace, { expected: {} });
  const server = http.createServer();
  let app;
  let failed = 0;
  function check(name, test) {
    try {
      test();
      console.log(`PASS ${name}`);
    } catch (error) {
      failed++;
      console.error(`FAIL ${name}: ${error.message}`);
    }
  }
  try {
    await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    process.env.PORT = String(port);
    app = next({ dev: !reuseProd, dir: process.cwd(), hostname: "127.0.0.1", port, httpServer: server });
    const handler = app.getRequestHandler();
    await app.prepare();
    server.on("request", handler);
    const origin = `http://127.0.0.1:${port}`;
    const get = (route, init = {}) => fetch(`${origin}${route}`, { redirect: "error", signal: AbortSignal.timeout(120_000), ...init });

    const unknown = await get("/packs/fx-unknown/notes");
    await unknown.text();
    check("a page of an unknown pack returns HTTP 404", () => assert.equal(unknown.status, 404));
    const off = await get(`/packs/${CONTRACT_PACK_ID}/notes`);
    const offHtml = await off.text();
    check("a page of a pack that is off says so and leads to its switch", () => {
      assert.equal(off.status, 200);
      assert.match(offHtml, /This pack is turned off/);
      assert.match(offHtml, new RegExp(`href="/system\\?tab=versions&amp;pack=${CONTRACT_PACK_ID}"`));
    });
    // What was a pack's own About page is its record in System > Versions and updates.
    for (const id of ["fx-unknown", "fx-held", CONTRACT_PACK_ID]) {
      const moved = await get(`/packs/${id}`, { redirect: "manual" });
      check(`/packs/${id} leads to its record in Versions`, () => {
        assert.ok(moved.status === 307 || moved.status === 308, String(moved.status));
        assert.equal(moved.headers.get("location"), `/system?tab=versions&pack=${id}`);
      });
    }
    const versions = await get("/system?tab=versions");
    const versionsHtml = await versions.text();
    // The rows reach the browser as data and are drawn there.
    check("a pack that is off and one that is held keep their rows", () => {
      assert.equal(versions.status, 200);
      for (const id of ["fx-held", CONTRACT_PACK_ID]) assert.ok(versionsHtml.includes(`\\"id\\":\\"${id}\\"`), id);
    });

    // Overview reads the jobs, so it has them from while the pack was off.
    const before = await get("/");
    assert.equal(before.status, 200);
    await before.text();

    // Enable the pack without starting the scheduler.
    const enabled = await fetch(`http://127.0.0.1:${port}/api/packs/${CONTRACT_PACK_ID}/enabled`, {
      method: "POST",
      headers: { origin: `http://127.0.0.1:${port}`, "sec-fetch-site": "same-origin", "content-type": "application/json" },
      body: JSON.stringify({ enabled: true }),
      signal: AbortSignal.timeout(120_000),
    });
    assert.equal(enabled.status, 200, await enabled.text());
    const jobs = await (await get("/api/jobs")).json();
    assert.ok(jobs.some((job) => job.id === "notes-digest"), "job definition is visible with scheduler off");
    const page = await get(`/packs/${CONTRACT_PACK_ID}/notes`);
    const html = await page.text();
    assert.equal(page.status, 200);
    check("contributed page shows the data's age and that the scheduler is off", () => {
      assert.ok(html.includes("scheduler is off"), "expected the scheduler-off freshness message");
      assert.ok(!html.includes("its job notes-digest is not installed"));
    });
    const start = await get("/");
    const startHtml = await start.text();
    check("Overview renders after enabling the pack, without a missing-job message", () => {
      assert.equal(start.status, 200);
      assert.ok(!startHtml.includes("its job notes-digest is not installed"));
      assert.match(startHtml, /<h1[^>]*>Overview</);
      // The module still declares a card for the start page. Overview draws none.
      assert.ok(!startHtml.includes("Fixture CI"), "no card of a pack");
    });
    // The same for the retired Inbound reader and renderer: the source is skipped, the page says why.
    const inboundPage = await get("/inbound");
    const inboundHtml = await inboundPage.text();
    check("Inbound skips a source with the retired TeamCity reader and says it was removed", () => {
      assert.equal(inboundPage.status, 200);
      assert.match(inboundHtml, /reader (&#x27;|')?teamcity-builds(&#x27;|')? was removed/);
      assert.ok(!inboundHtml.includes("Old TeamCity"), "the retired source draws no tab");
    });
    await checkInbound(workspace, get, origin);
  } finally {
    server.closeAllConnections();
    server.close();
    await app?.close();
  }
  return failed ? 1 : 0;
}

function writeConfig(workspace, extraPacks = []) {
  const moduleRoots = [CONTRACT_PACK_ID, "fx-held", ...extraPacks].map(id => `packs/${id}/modules`);
  fs.writeFileSync(path.join(workspace, "dodd.config.yaml"), JSON.stringify({
    moduleRoots, jobs: { "notes-digest": { enabled: true } },
  }));
}

function installProvider(workspace, packId, sourceId, provider, pages) {
  const { dir, moduleRoot } = installSiblingPack(workspace, packId, "1.0.0");
  fs.appendFileSync(path.join(dir, "dodd.pack.yaml"), "contributions:\n  - { id: feed, type: provider, entry: provider.cjs }\n" +
    (pages ?? []).map(p => `  - { id: ${p.id}, type: page, entry: modules/${packId}/dodd.module.yaml }\n`).join(""));
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: packId }));
  fs.writeFileSync(path.join(dir, "provider.cjs"), `exports.version = 1;\n${provider}\n`);
  fs.writeFileSync(path.join(moduleRoot, packId, "dodd.module.yaml"), JSON.stringify({
    name: packId,
    dashboardProvider: { version: 1, entry: "../../provider.cjs" },
    contributes: { inbound: [{ id: sourceId, label: sourceId, reader: "provider", renderer: "provider" }], ...(pages ? { pages } : {}) },
  }));
  return dir;
}

function writeGithubRows(dir, reviewAt) {
  const rows = [
    { source: "github", srcLabel: "GitHub", key: REVIEW_KEY, type: "pr-review", age_iso: reviewAt, url: REVIEW_URL,
      decision: { kind: "review-request", label: "Review requested" } },
    { source: "github", srcLabel: "GitHub", key: ROUTINE_KEY, type: "pr-mine", age_iso: REVIEW_AT },
    // A provider that repeats a key with older activity: the host keeps one row, the newest.
    { source: "github", srcLabel: "GitHub", key: REVIEW_KEY, type: "pr-review", age_iso: "2025-12-01T00:00:00Z", url: "https://example.invalid/older",
      decision: { kind: "review-request", label: "Older duplicate" } },
  ];
  const table = {
    version: 1,
    columns: [{ header: "Pull request" }],
    filters: [
      { id: "", label: "All" },
      { id: "review", label: "Awaiting my review" },
      { id: FOLLOW_UP_FILTER, label: "Follow-up" },
    ],
    empty: "No fixture rows",
    items: {
      [REVIEW_KEY]: { group: "fixture/project", sort: reviewAt, filters: ["", "review"],
        cells: [[{ kind: "link", text: "Review <fixture> & details", href: REVIEW_URL }]] },
      [ROUTINE_KEY]: { group: "fixture/project", sort: REVIEW_AT, filters: ["", FOLLOW_UP_FILTER], cells: [[{ text: "Routine update" }]] },
    },
  };
  fs.writeFileSync(path.join(dir, "rows.json"), JSON.stringify({ rows, table, cached: false }));
}

/** What the server sends along with a page, in the pieces of the answer. */
function sentWith(html) {
  return [...html.matchAll(/self\.__next_f\.push\((\[1,"(?:[^"\\]|\\.)*"\])\)<\/script>/g)].map((m) => JSON.parse(m[1])[1]).join("");
}
/** A list is drawn in the browser from the page's data. Inbound's has `rows`, a pack page's `own`. */
function viewOf(html, field = '"rows":[') {
  const lines = sentWith(html).split("\n");
  // A development build sends the same once more for React's tools, with "$Y" for what lies too deep.
  const line = lines.find((l) => l.includes(field) && l.includes('"sources":[') && !l.includes('"$Y"'));
  assert.ok(line, "the page sends the list's data");
  // What stands in the data twice is sent once, and named by its line and the way to it: "$1f:sources:0:rows".
  const whole = (value) => {
    const [, id, way] = typeof value === "string" ? (/^\$([0-9a-f]+)((?::[^:]+)*)$/.exec(value) ?? []) : [];
    if (id) {
      const from = lines.find((l) => l.startsWith(`${id}:`));
      assert.ok(from, value);
      return way.split(":").slice(1).reduce((at, key) => whole(at[key === "props" && Array.isArray(at) ? 3 : key]), JSON.parse(from.slice(id.length + 1)));
    }
    return value && typeof value === "object" ? (Array.isArray(value) ? value.map(whole) : Object.fromEntries(Object.entries(value).map(([key, v]) => [key, whole(v)]))) : value;
  };
  return whole(JSON.parse(line.slice(line.indexOf(":") + 1)));
}

async function checkInbound(workspace, get, origin) {
  // Where an address ends up (one with old names goes on to the new one), and the answer there.
  const arrive = async (route) => {
    const response = await get(route, { redirect: "manual" });
    const body = await response.text();
    const to = response.headers.get("location") ?? body.match(/http-equiv="refresh" content="\d+;\s*url=([^"]+)"/i)?.[1]?.replaceAll("&amp;", "&");
    if (to) return arrive(to.replace(/^https?:\/\/[^/]+/, ""));
    assert.equal(response.status, 200, route);
    return { route, body };
  };
  const page = async (route) => (await arrive(route)).body;
  const feed = async () => {
    const response = await get("/api/inbound");
    assert.equal(response.status, 200);
    return response.json();
  };
  const post = (route, body) => fetch(`${origin}${route}`, {
    method: "POST",
    headers: { origin, "sec-fetch-site": "same-origin", "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(120_000),
  });
  // What the Review page lists: its loader reads this queue, and draws it in the browser.
  const review = async () => {
    assert.match(await page("/review"), /<h1>Review<\/h1>/);
    return (await get("/api/review/queue")).json();
  };
  const reviewIds = (queue) => queue.items.map(item => item.id);
  // The menu's number follows the frame: the response carries it as data for the shell, not as markup. "unavailable" also
  // stands for "at least 0": nothing waits, but a source (here the broken one) could not be read.
  const railCount = (html) => {
    const found = html.match(/reviewItems\\?":(\d+|null),\\?"reviewPartial\\?":(true|false)/);
    assert.ok(found, "the page carries the shell's counts");
    return found[1] === "null" || (found[1] === "0" && found[2] === "true") ? "unavailable" : found[1];
  };
  /** The keys of the records that are not archived, with a source's filter if one is named. */
  const held = (html, filter) => viewOf(html).rows.filter((r) => r.state !== "archived" && (!filter || r.filters.includes(filter))).map((r) => r.key);

  assert.deepEqual(viewOf(await page(BOOKMARK)).sources, []);
  assert.deepEqual((await feed()).tabs, []);

  const github = installProvider(workspace, GITHUB_PACK, "github", `
    const read = () => JSON.parse(require("node:fs").readFileSync(require("node:path").join(__dirname, "rows.json"), "utf8"));
    exports.createDashboardProvider = () => ({ readSource: async () => read(), cachedSource: read });
  `);
  writeGithubRows(github, REVIEW_AT);
  installProvider(workspace, BROKEN_PACK, "broken", `
    exports.createDashboardProvider = () => ({
      readSource: async () => { throw new Error("Synthetic sibling read failed"); },
      cachedSource: () => null,
    });
  `);
  writeConfig(workspace, [GITHUB_PACK, BROKEN_PACK]);
  // The dashboard rechecks module roots after its two-second contribution cache expires.
  await delay(2100);

  const bookmarked = await arrive(BOOKMARK);
  assert.equal(bookmarked.route, "/inbound?filter=review&source=github", "the old tab is the new source");
  assert.deepEqual(held(bookmarked.body, "review"), [REVIEW_KEY], "saved GitHub filter selects the review row");
  const twice = new URL((await arrive(`${BOOKMARK}&tab=broken&filter=unknown`)).route, origin).searchParams;
  assert.deepEqual([twice.get("source"), twice.get("filter")], ["github", "review"], "first query values win");
  const missing = viewOf(await page("/inbound?tab=missing&filter=unknown"));
  assert.ok(!missing.sources.some((s) => s.id === "missing"), "an unknown source stays unknown");
  assert.match(JSON.stringify(missing.partial), /Synthetic sibling read failed/, "a failed source is named with its reason, not counted as 0");
  const view = viewOf(bookmarked.body);
  assert.equal(view.rows.find((r) => r.key === REVIEW_KEY).title, "Review <fixture> & details");
  assert.ok(view.filters[FOLLOW_UP_FILTER], "a source's own filter is offered");
  assert.deepEqual(held(bookmarked.body, FOLLOW_UP_FILTER), [ROUTINE_KEY], "and holds its own row");
  const opened = await (await get(`/api/inbound/record?id=${encodeURIComponent(`github:${REVIEW_KEY}`)}`)).json();
  assert.equal(opened.url, REVIEW_URL, "the record has its address at the source");
  console.log("PASS Inbound bookmarks, query fallback and source filters");

  const before = await feed();
  assert.deepEqual(before.sources.github.rows.map(({ source, key }) => [source, key]), [
    ["github", REVIEW_KEY], ["github", ROUTINE_KEY],
  ]);
  assert.equal(before.sources.github.rows[0].url, REVIEW_URL);
  assert.deepEqual(before.sources.github.rows.map(row => row.id), [`github:${REVIEW_KEY}`, `github:${ROUTINE_KEY}`], "rows carry the host identity");
  assert.equal((await post("/api/inbound/archive", { source: "github", key: "bad\nkey", archived: true })).status, 400, "an unusable key cannot be archived");
  assert.equal(before.sources.broken.error, "Synthetic sibling read failed");
  // One review request, one identity: the Review item id names the source and the key of the Inbound row. The routine PR update is Inbound only.
  const waiting = await review();
  assert.deepEqual(reviewIds(waiting), [`inbound:github/${REVIEW_KEY}`], "the review request is in Review, the routine update is not");
  assert.deepEqual(before.all.map(row => row.id).sort(), [`github:${REVIEW_KEY}`, `github:${ROUTINE_KEY}`].sort(), "both rows are in Inbound");
  assert.equal(waiting.items[0].state.word, "Review requested", "Review shows the provider's label, from the newest of two rows with one key");
  assert.deepEqual(before.sources.github.rows.map(row => row.key), [REVIEW_KEY, ROUTINE_KEY], "the repeated key is one row in Inbound");
  assert.equal(railCount(await page(BOOKMARK)), "1", "the rail count includes the Inbound decision request");
  assert.ok(waiting.partial && waiting.unread.some(u => u.source === "inbound" && /can't be read/.test(u.reason)), "a failing sibling source is named in Review, not read as nothing waiting");
  assert.match(await page("/inbound?tab=broken"), /Synthetic sibling read failed/);
  const archived = await post("/api/inbound/archive", { source: "github", key: REVIEW_KEY, archived: true, activityAt: REVIEW_AT });
  assert.equal(archived.status, 200);
  assert.deepEqual(await archived.json(), { ok: true, source: "github", key: REVIEW_KEY, archived: true, previous: null }, "a first archive replaced no entry (Undo sends previous back)");
  const archiveFile = path.join(workspace, ".dodd", "inbound", "archive.json");
  const archive = fs.readFileSync(archiveFile, "utf8");
  assert.equal(JSON.parse(archive)[`github:${REVIEW_KEY}`].activityAt, REVIEW_AT);
  assert.deepEqual(held(await page(BOOKMARK), "review"), []);
  assert.deepEqual((await feed()).all.map(row => row.key), [ROUTINE_KEY]);
  assert.deepEqual(reviewIds(await review()), [], "archiving the row in Inbound clears it from Review");
  assert.equal(railCount(await page(BOOKMARK)), "unavailable", "and from the rail count, which stays open while a source is broken");
  writeGithubRows(github, "2026-01-02T00:00:00Z");
  const back = await page(BOOKMARK);
  assert.deepEqual(held(back, "review"), [REVIEW_KEY], "new activity resurfaces the same row");
  assert.deepEqual(reviewIds(await review()), [`inbound:github/${REVIEW_KEY}`], "and the same Review item");
  assert.equal(railCount(await page(BOOKMARK)), "1", "and the rail count");
  console.log("PASS Inbound source identity, archive, reappearance and independent source failure");

  const disabled = await post(`/api/packs/${GITHUB_PACK}/enabled`, { enabled: false });
  assert.equal(disabled.status, 200, await disabled.text());
  assert.equal((await feed()).sources.github, undefined);
  const fallback = await page(BOOKMARK);
  assert.match(fallback, /Synthetic sibling read failed/);
  assert.deepEqual(held(fallback), []);
  assert.deepEqual(reviewIds(await review()), [], "a disabled provider leaves no decision request in Review");
  assert.equal(railCount(fallback), "unavailable", "a disabled provider is not counted in the rail");
  assert.equal(fs.readFileSync(archiveFile, "utf8"), archive);
  console.log("PASS Inbound with an absent or disabled provider");

  // A provider that never answers cannot hold Review: it renders what the caches know, with a partial state.
  const enabled = await post(`/api/packs/${GITHUB_PACK}/enabled`, { enabled: true });
  assert.equal(enabled.status, 200, await enabled.text());
  installProvider(workspace, HUNG_PACK, "hung", `
    exports.createDashboardProvider = () => ({ readSource: () => new Promise(() => {}), cachedSource: () => null });
  `);
  writeConfig(workspace, [GITHUB_PACK, BROKEN_PACK, HUNG_PACK]);
  await delay(2100);
  const started = Date.now();
  const slow = await review();
  assert.ok(Date.now() - started < 60_000, "Review answered while a provider never did");
  assert.ok(slow.partial && slow.unread.some(u => u.source === "inbound" && /only requests that were loaded before/.test(u.reason)), "the hung provider is named as a partial state");
  assert.deepEqual(reviewIds(slow), [`inbound:github/${REVIEW_KEY}`], "the item the caches know is still listed");
  console.log("PASS Review with a provider that never answers");

  await checkPackPage(workspace, page, get);
}

/** A source a pack page lists: the page gets the filter its links carry, a cell keeps its title,
 *  and the source's old Inbound address opens the page instead of the default tab. */
async function checkPackPage(workspace, page, get) {
  const dir = installProvider(workspace, HOSTED_PACK, "hosted", `
    const read = () => JSON.parse(require("node:fs").readFileSync(require("node:path").join(__dirname, "rows.json"), "utf8"));
    exports.createDashboardProvider = () => ({ readSource: async () => read(), cachedSource: read });
  `, [{ id: "queue", label: "Queue", sources: ["hosted"] }]);
  const at = "2026-01-03T00:00:00Z";
  const hostedRows = {
    cached: false,
    rows: [{ key: "alpha", type: "item", age_iso: at }, { key: "beta", type: "item", age_iso: at }],
    table: {
      version: 1,
      columns: [{ header: "Name", fill: true }, { header: "Path", mono: true }],
      filters: [{ id: "", label: "All" }, { id: "mine", label: "Mine" }],
      empty: "No hosted rows",
      order: "source",
      items: {
        alpha: { group: "g", sort: at, filters: ["", "mine"], cells: [[{ text: "Alpha" }], [{ text: "…/trees/alpha", title: "/work/trees/alpha" }]] },
        beta: { group: "g", sort: at, filters: [""], cells: [[{ text: "Beta" }], [{ text: "…/trees/beta" }]] },
      },
    },
  };
  fs.writeFileSync(path.join(dir, "rows.json"), JSON.stringify(hostedRows));
  writeConfig(workspace, [GITHUB_PACK, BROKEN_PACK, HOSTED_PACK]);
  await delay(2100);
  // Drawn in the browser, too (scripts/provider-detail.selftest.ts).
  const hosted = async (at) => {
    const html = await page(at);
    const { sources, own, partial } = viewOf(html, '"own":');
    assert.deepEqual([sources.map((s) => s.tab.id), own, partial], [["hosted"], false, []]);
    const query = JSON.parse(sentWith(html).match(/"query":(\{[^}]*\})/)[1]);
    return { ...sources[0], keys: sources[0].rows.map((r) => r.key), query };
  };
  const route = `/packs/${HOSTED_PACK}/queue`;

  const all = await hosted(route);
  assert.deepEqual([all.keys, all.query.filter], [["alpha", "beta"], "$undefined"]);
  assert.equal(all.tab.table.items.alpha.cells[1][0].title, "/work/trees/alpha", "a cell keeps its title");
  assert.deepEqual(all.tab.table.filters.map((f) => f.label), ["All", "Mine"]);
  const mine = await hosted(`${route}?tab=hosted&filter=mine`);
  assert.deepEqual([mine.keys, mine.query], [["alpha", "beta"], { tab: "hosted", filter: "mine" }], "every row, and the filter that the address names");
  assert.deepEqual((await hosted(`${route}?tab=other&tab=hosted&filter=mine&filter=x`)).query, { tab: "other", filter: "mine" }, "the first of each counts");

  // Inbound streams behind its loading state, so the redirect may arrive in the page (a refresh meta) instead of a 307.
  const moved = await get("/inbound?tab=hosted&filter=mine", { redirect: "manual" });
  const body = await moved.text();
  const target = moved.headers.get("location") ?? body.match(/http-equiv="refresh" content="\d+;\s*url=([^"]+)"/i)?.[1]?.replaceAll("&amp;", "&");
  assert.equal(target?.replace(/^https?:\/\/[^/]+/, ""), `${route}?tab=hosted&filter=mine`, "the old Inbound address opens the pack page");
  assert.ok(!body.includes("/work/trees/alpha"), "and sends no Inbound list in its place");

  // A failed read: the plain error, and the provider's own message beside it.
  fs.writeFileSync(path.join(dir, "rows.json"), JSON.stringify({
    cached: false, rows: [], error: "Hosted rows could not be read.", detail: "tool exit 4: <b>sign in</b> first",
  }));
  const failed = await hosted(route);
  assert.deepEqual([failed.keys, failed.error, failed.detail], [[], "Hosted rows could not be read.", "tool exit 4: <b>sign in</b> first"]);

  // A read that failed part-way: the error and its detail beside the rows it returned, on the pack page and on Inbound.
  const partialRead = { error: "Only some rows could be read.", detail: "page 2: timed out" };
  fs.writeFileSync(path.join(dir, "rows.json"), JSON.stringify({ ...hostedRows, rows: hostedRows.rows.slice(0, 1), ...partialRead }));
  const partial = await hosted(route);
  assert.deepEqual([partial.keys, partial.error, partial.detail], [["alpha"], partialRead.error, partialRead.detail], "a partly failed source has its error, its detail and the rows it returned");
  const github = path.join(path.dirname(dir), GITHUB_PACK);
  const githubRows = JSON.parse(fs.readFileSync(path.join(github, "rows.json"), "utf8"));
  fs.writeFileSync(path.join(github, "rows.json"), JSON.stringify({ ...githubRows, ...partialRead }));
  const inbound = await page("/inbound?tab=github");
  const read = viewOf(inbound);
  assert.equal(read.sources.find((s) => s.id === "github").note, "read in part", "Inbound warns about a partial read");
  const said = read.partial.find((p) => p.name === "github").reason;
  assert.ok(said.includes(partialRead.error) && said.includes(partialRead.detail), "with what was wrong");
  assert.ok(read.rows.some((r) => r.source === "github"), "beside the rows it returned");
  fs.writeFileSync(path.join(github, "rows.json"), JSON.stringify(githubRows));
  console.log("PASS pack page filters, cell titles, source detail and the old Inbound address");
}
