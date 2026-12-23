// The frame of a page is sent before the shell's counters are worked out. The spec
// runs its own dashboards on its own workspace, with e2e/fixtures/slow-counters.cjs preloaded, so a
// counter source can be made slow or broken without a switch in the app:
//   - the menu and the title arrive before a slow counter source is asked, also when they are late to leave;
//   - until the counters arrive the shell shows none (no dash, no "?", no 0), then puts them in place
//     without moving the menu, the phone tab bar or the tabs beside them;
//   - a refresh keeps the old numbers until the new ones are there;
//   - a failed source leaves the page whole; one that does not answer holds back neither a click nor the content;
//   - the 10 s guard of lib/frame-sent.ts never has to give way.
// Order decides here, not a clock: a source is held until the case has seen what must come first, so
// whatever waits for the source never gets there, and the source gives up and says so in its log.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import playwright from "playwright-core";
import { dashboardEnv, launchBrowser, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { eventually } from "../lib/page.mjs";
import { VIEWPORTS } from "../lib/spec.mjs";

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const PRELOAD = path.join(APP, "e2e", "fixtures", "slow-counters.cjs").replaceAll("\\", "/");
const OUT = process.env.E2E_OUT;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** How late the frame of a held page leaves: far longer than a pause could put the counters off, so
 *  counters asked on a timer are asked first. */
const FRAME_MS = 2000;
/** Marks the requests of this spec: the preload holds and delays no others. */
const WATCHED = { "x-e2e-watched": "1" };

let tmp;
let workspace;
let env;
let browser;
let main; // the dashboard of every case but the slow releases count
const servers = [];

const controlOf = (name) => path.join(tmp, `${name}.json`);
const set = (name, value) => fs.writeFileSync(controlOf(name), JSON.stringify(value));
const logOf = (name) => (fs.existsSync(`${controlOf(name)}.log`) ? fs.readFileSync(`${controlOf(name)}.log`, "utf8").trim().split("\n") : []);
const notes = (name, what) => logOf(name).filter((line) => line.endsWith(` ${what}`)).length;

/** Hold the Review count from here on. `asked` waits until it is, `inTime` says nobody had to give up
 *  and `release` lets it answer. The frame leaves late unless `slowFrame` is false. */
function hold(name, { slowFrame = true } = {}) {
  set(name, { hold: true, frameMs: slowFrame ? FRAME_MS : 0 });
  const [before, gaveUp, late] = [notes(name, "block"), notes(name, "gave up"), notes(name, "late")];
  return {
    asked: () => eventually(() => assert.ok(notes(name, "block") > before, "the held source was asked"), { timeout: 60_000 }),
    inTime: (what) => {
      assert.equal(notes(name, "late") > late, slowFrame, `the frame was ${slowFrame ? "" : "not "}made to leave late`);
      assert.equal(notes(name, "gave up"), gaveUp, `${what} while the source had not answered\n${logOf(name).slice(-25).join("\n")}`);
    },
    release: () => set(name, {}),
  };
}

async function start(name, control) {
  set(name, control);
  const server = await startDashboard({
    app: APP,
    env: dashboardEnv({ home: workspace, dist: ".next-e2e", extra: { ...env, NODE_OPTIONS: `--require "${PRELOAD}"`, E2E_COUNTERS: controlOf(name) } }),
  });
  servers.push(server);
  return server;
}

function report(n) {
  const file = path.join(workspace, "content", "ops-runs", "notes-digest", "2026-12", `2026-12-0${n}-notes-digest.md`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `---\njob: notes-digest\ndate: 2026-12-0${n}\nreviewed: false\n---\n\n# Notes digest ${n}\n\nThree notes.\n`);
}

before(async () => {
  tmp = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), "dodd-frame-first-"));
  workspace = path.join(tmp, "workspace");
  const made = spawnSync(process.execPath, ["--import", "tsx", path.join(APP, "e2e", "fixtures", "e2e-workspace.ts"), "full", workspace], { cwd: APP, encoding: "utf8", env: { ...dashboardEnv({}) }, windowsHide: true });
  assert.equal(made.status, 0, made.stderr);
  const info = JSON.parse(made.stdout.trim().split("\n").pop());
  const agy = path.join(tmp, "agy");
  env = { CLAUDE_CONFIG_DIR: info.CLAUDE_CONFIG_DIR, CODEX_HOME: info.CODEX_HOME, AGY_HOME: agy, ANTIGRAVITY_HOME: agy, DODD_WIDGET: "0" };
  report(1);
  report(2);
  main = await start("main", {});
  browser = await launchBrowser(playwright, process.env.E2E_BROWSER);
});

after(async () => {
  await browser?.close();
  for (const server of servers) server.stop();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

/** Read a page as a browser does (gzip) and note which marks arrived; `whenSeen` runs once all have. */
function read(url, marks, whenSeen) {
  return new Promise((resolve, reject) => {
    const seen = {};
    let text = "";
    let then;
    http.get(url, { headers: { "accept-encoding": "gzip", ...WATCHED } }, (res) => {
      const body = res.headers["content-encoding"] === "gzip" ? res.pipe(zlib.createGunzip()) : res;
      body.setEncoding("utf8");
      body.on("data", (chunk) => {
        text += chunk;
        for (const [name, mark] of Object.entries(marks)) if (text.includes(mark)) seen[name] = true;
        if (whenSeen && !then && Object.keys(marks).every((name) => seen[name])) {
          then = whenSeen();
          then.catch(reject);
        }
      });
      body.on("end", () => Promise.resolve(then).then(() => resolve({ status: res.statusCode, seen }), reject));
      body.on("error", reject);
    }).on("error", reject);
  });
}

async function open(server, kind) {
  const context = await browser.newContext({ ...VIEWPORTS[kind], extraHTTPHeaders: WATCHED });
  const page = await context.newPage();
  const problems = [];
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error" || /hydrat/i.test(m.text())) problems.push(m.text());
  });
  return { page, problems, url: (p) => `${server.base}${p}`, close: () => context.close() };
}

const shot = async (page, name) => {
  if (OUT) await page.screenshot({ path: path.join(OUT, `frame-first-${name}.png`) });
};

/** The counter in each place that shows one ("" where none is drawn). */
const counters = (page) => page.evaluate(() => ({
  rail: document.querySelector('.dodd-rail a[data-page="review"] .dodd-count-badge [data-part="value"]')?.textContent ?? "",
  phoneTab: document.querySelector('.dodd-phone-tabs a[href="/review"] .dodd-count-badge [data-part="value"]')?.textContent ?? "",
  inbound: document.querySelector('.canvas > .dodd-tabs a[data-page="inbound"] [data-part="count"]')?.textContent.trim() ?? "",
}));

const arrived = (page) => eventually(async () => {
  const c = await counters(page);
  assert.ok(c.rail && c.inbound, `the counters are there: ${JSON.stringify(c)}`);
  return c;
}, { timeout: 60_000 });

/** The shell has taken over the server's HTML: React has put its props on the menu. */
const hydrated = (page, timeout) => page.waitForFunction(() => Object.keys(document.querySelector(".dodd-rail") ?? {}).some((key) => key.startsWith("__reactProps")), null, { timeout });

const boxes = (page) => page.evaluate(() => Object.fromEntries(
  [["rail", ".dodd-rail [data-part='entry']"], ["phone", ".dodd-phone-tabs > *"], ["words", ".dodd-phone-tabs [data-part='label']"], ["tabs", ".canvas > .dodd-tabs a"], ["main", "main"]].map(([name, selector]) => [
    name,
    [...document.querySelectorAll(selector)].map((el) => {
      const r = el.getBoundingClientRect();
      return { id: el.getAttribute("data-page") ?? el.getAttribute("href") ?? el.getAttribute("data-action"), x: r.x, y: r.y, width: r.width, height: r.height };
    }),
  ]),
));

const footOf = async (page) => {
  await page.locator('.dodd-phone-tabs [data-action="more"]').click();
  const foot = page.locator(".phone-more-foot > span").first();
  await foot.waitFor();
  return foot;
};

// Routes with a loading boundary. A route without one (/packs, a project, a roadmap, Sessions) sends its
// frame together with its page, so there the frame also waits for the page's own work.
for (const [route, title] of [["/", "Overview"], ["/inbox", "Work"], ["/system", "System"]]) {
  test(`the menu and the title of ${route} are sent before a slow counter source is asked`, async () => {
    const name = `frame${route.replaceAll("/", "-")}`;
    const server = await start(name, {}); // its own, so the first read below is the first page it renders
    try {
      for (const [which, slowFrame] of [["first page of a fresh server", true], ["a later page", false]]) {
        const source = hold(name, { slowFrame });
        const got = await read(`${server.base}${route}`, { frame: 'id="page-nav"', title: `data-fallback="${title}"` }, async () => {
          await source.asked();
          source.release();
        });
        assert.equal(got.status, 200);
        assert.deepEqual(got.seen, { frame: true, title: true }, `${which}: menu and title are in the page`);
        source.inTime(`${which}: the menu and the title arrived`);
      }
    } finally {
      server.stop();
    }
  });
}

for (const kind of ["desktop", "phone"]) {
  test(`${kind}: no counter until it arrives, then in place without a jump`, async () => {
    set("main", {});
    const { page, problems, url, close } = await open(main, kind);
    try {
      await page.goto(url("/inbound"));
      const first = await arrived(page);
      // No request of the first page (a link prefetch) may still be on its way: it would take the block.
      await page.waitForLoadState("networkidle");
      await page.goto("about:blank");
      const source = hold("main");
      const loading = page.goto(url("/inbound"), { waitUntil: "commit" });
      await loading;
      await hydrated(page, 30_000);
      await source.asked();
      await shot(page, `${kind}-waiting`);
      assert.deepEqual(await counters(page), { rail: "", phoneTab: "", inbound: "" }, `nothing before the values arrive: no dash, no ?, no 0\n${logOf("main").slice(-25).join("\n")}`);
      const early = await boxes(page);
      if (kind === "phone") {
        const foot = await footOf(page);
        assert.equal((await foot.textContent()).trim(), "", "More names no count before it has one");
        const height = (await foot.boundingBox()).height;
        source.inTime("the page was taken over and showed no count");
        source.release();
        await eventually(async () => assert.match(await foot.textContent(), /2 unread reports · \d+ active mission/), { timeout: 60_000 });
        assert.equal((await foot.boundingBox()).height, height, "More does not jump");
        await shot(page, "phone-more");
        await page.locator(".phone-more-close").click();
      } else {
        source.inTime("the page was taken over and showed no count");
        source.release();
      }
      const values = await arrived(page);
      await shot(page, `${kind}-arrived`);
      assert.deepEqual(values, first, "the same numbers as at the first load");
      const late = await boxes(page);
      // With a one-digit Inbound count and up to two digits at the Inbox nothing moves at all: their tabs held the width.
      for (const name of ["rail", "phone", "words", "tabs", "main"]) assert.deepEqual(late[name], early[name], `${name} did not move`);
      assert.deepEqual(problems, [], "no console error and no hydration warning");
    } finally {
      await close();
    }
  });
}

test("phone: a refresh keeps the old numbers until the new ones arrive", async () => {
  set("main", {});
  const { page, problems, url, close } = await open(main, "phone");
  try {
    await page.goto(url("/inbound"));
    const old = await arrived(page);
    await page.waitForLoadState("networkidle");
    let foot = await footOf(page);
    assert.match(await foot.textContent(), /^2 unread reports/);
    await page.locator(".phone-more-close").click();
    // Every state the two counters in view pass through.
    await page.evaluate(() => {
      window.__seen = [];
      const note = () => {
        const text = `${document.querySelector('.dodd-phone-tabs a[href="/review"] .dodd-count-badge [data-part="value"]')?.textContent ?? ""}/${document.querySelector('.canvas > .dodd-tabs a[data-page="inbound"] [data-part="count"]')?.textContent ?? ""}`;
        if (window.__seen.at(-1) !== text) window.__seen.push(text);
      };
      note();
      new MutationObserver(note).observe(document.body, { subtree: true, childList: true, characterData: true });
    });
    report(3);
    await sleep(500);
    const source = hold("main");
    foot = await footOf(page);
    const answered = page.waitForResponse((r) => r.url().includes("/inbound") && r.request().headers().rsc === "1");
    await page.getByRole("dialog").getByRole("button", { name: "Refresh this page" }).click();
    await answered;
    await source.asked();
    foot = await footOf(page);
    assert.match(await foot.textContent(), /^2 unread reports/, "the old number while the new one is worked out");
    source.inTime("the refreshed page was on its way");
    source.release();
    await eventually(async () => assert.match(await foot.textContent(), /^3 unread reports/), { timeout: 60_000 });
    assert.deepEqual(await page.evaluate(() => window.__seen), [`${old.phoneTab}/${old.inbound}`], "the badges never emptied");
    assert.deepEqual(problems, []);
  } finally {
    await close();
  }
});

test("a failed source leaves the frame and the page whole", async () => {
  set("main", { breakReports: true });
  report(4); // a changed folder is scanned again
  await sleep(500);
  const { page, problems, url, close } = await open(main, "phone");
  try {
    await page.goto(url("/system?tab=versions"));
    const foot = await footOf(page);
    await eventually(async () => assert.match(await foot.textContent(), /^\? unread reports · \d+ active mission/), { timeout: 60_000 });
    await eventually(async () => assert.match((await counters(page)).phoneTab, /^\d/), { timeout: 30_000 });
    await page.locator("main").getByRole("link", { name: "Notes fixture pack" }).waitFor({ timeout: 60_000 }); // the page is there
    assert.equal(await page.locator(".dodd-phone-tabs").isVisible(), true);
    assert.deepEqual(problems, []);
  } finally {
    await close();
  }
});

test("a slow counter holds back neither a click in the menu nor the content of the page", async () => {
  const late = await start("slow", { holdGit: true });
  const { page, problems, url, close } = await open(late, "desktop");
  try {
    const t0 = Date.now();
    await page.goto(url("/inbox"), { waitUntil: "commit" });
    await hydrated(page, 30_000);
    assert.deepEqual(await counters(page), { rail: "", phoneTab: "", inbound: "" });
    await page.locator('.dodd-rail a[data-page="knowledge"]').click();
    await page.locator(".topbar h1", { hasText: "Knowledge" }).waitFor({ timeout: 30_000 });
    await page.locator('main a[href*="/library"]').first().waitFor({ timeout: 30_000 });
    assert.equal((await counters(page)).rail, "", "the next page is there while the counters are still on their way");
    assert.ok(notes("slow", "block git") > 0, "the counter source was asked and has not answered");
    console.log(`frame-first: /inbox to /library with the counters still pending: ${Date.now() - t0} ms`);
    set("slow", {});
    await eventually(async () => assert.match((await counters(page)).rail, /^\d/), { timeout: 30_000 });
    assert.deepEqual(problems, []);
  } finally {
    await close();
  }
});

// Last: it reads what the dashboards above have logged.
test("no page ever waited for the guard to give way", () => {
  // Not `main`: its held source blocks the whole process, so another request there can reach the guard on a slow machine.
  const checked = servers.filter((server) => server !== main);
  assert.equal(checked.length, 4, "the dashboards of the three routes and the slow one");
  for (const server of checked) assert.doesNotMatch(server.log(), /frame guard/);
});
