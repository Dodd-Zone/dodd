// The Feed on the page kit (what every list does is spec 27), over a workspace of its own whose log grows here.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dashboardEnv, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { fileOf, writeTask } from "../fixtures/tasks.mjs";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { count, expectAccessible, expectKeyboard, expectWidths, focused, links, openedRow, openList, rows } from "../lib/list-page.mjs";
import { eventually } from "../lib/page.mjs";
import { flow } from "../lib/spec.mjs";

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-feed-")));
const desktop = { server: "empty", kinds: ["desktop"] };
const HOMES = ["CLAUDE_CONFIG_DIR", "CODEX_HOME", "AGY_HOME", "ANTIGRAVITY_HOME"];
/** A workspace and its dashboard, with a clock so many hours east of UTC. */
async function serve(name, east, events = true, busy = "") {
  const ws = path.join(root, name);
  const homes = Object.fromEntries(HOMES.map((h) => [h, path.join(root, "homes", name, h)]));
  for (const dir of [ws, ...Object.values(homes)]) fs.mkdirSync(dir, { recursive: true });
  if (events) {
    const made = spawnSync(process.execPath, ["--import", "tsx", path.join(app, "e2e", "fixtures", "feed.ts"), ws, homes.CLAUDE_CONFIG_DIR, String(east * 60), busy], { cwd: app, encoding: "utf8", windowsHide: true });
    assert.equal(made.status, 0, made.stderr);
  } else fs.writeFileSync(path.join(ws, "dodd.config.yaml"), "moduleRoots: []\n");
  // In "Etc/GMT-3" the clock is three hours ahead of UTC.
  const TZ = `Etc/GMT${east > 0 ? "-" : "+"}${Math.abs(east)}`;
  return { ws, ...(await startDashboard({ app, env: dashboardEnv({ home: ws, dist: ".next-e2e", extra: { TZ, DODD_WIDGET: "0", ...homes } }) })) };
}
let main;
/** Nothing ever happened there. The suite's own empty workspace gets notes from other specs. */
let nothing;
// There it is between 14:00 and 15:00, or from 21:00 UTC on 10 hours earlier: the day has begun, and does not end during the test.
const NOON = 14 - new Date().getUTCHours();
before(async () => {
  main = await serve("main", NOON < -12 ? NOON + 12 : NOON);
  nothing = await serve("nothing", 0, false);
});
after(() => {
  main?.stop();
  nothing?.stop();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

const url = (query = "") => `${main.base}/activity${query}`;
const query = (page) => decodeURIComponent(new URL(page.url()).search);
const text = async (locator) => (await locator.innerText()).replace(/\s+/g, " ").trim();
const search = (page) => page.getByRole("searchbox", { name: "Search the feed" });
const total = (page, n) => eventually(async () => assert.equal(await rows(page).count(), n));
const row = (page, words) => rows(page).filter({ hasText: words }).first();
const topOf = async (locator) => Math.round((await locator.boundingBox()).y);
const logOf = (ws) => path.join(ws, ".dodd", "activity", `${new Date().toISOString().slice(0, 7)}.jsonl`);
/** The number the toolbar says is the number of rows, drawn and for a screen reader. */
const counts = (page, drawn, said = drawn) => eventually(async () => {
  const shown = page.locator(".dodd-page .dodd-toolbar [data-part='end'] > [data-part='count']");
  assert.deepEqual([await shown.textContent(), await count(page), String(await rows(page).count())], [drawn, said, drawn.match(/^\d+/)[0]]);
  if (page.viewportSize().width > 1000) assert.ok(await shown.isVisible(), "the number can be seen");
});
let added = 0;
const add = (title, ws = main.ws) => fs.appendFileSync(logOf(ws), `${JSON.stringify({ at: new Date().toISOString(), kind: "inbox.captured", ref: `inbox/new-${++added}.md`, title, detail: "capture", actor: "claude", via: "mcp" })}\n`);
/** Takes back what a test added to the log: tests share it. On the first day of a month there is no file yet. */
const restoring = async (body, file = logOf(main.ws)) => {
  const was = fs.existsSync(file) ? fs.readFileSync(file) : null;
  try { await body(); } finally {
    if (was) fs.writeFileSync(file, was);
    else fs.rmSync(file, { force: true });
  }
};
const tick = async (page, filter, ...names) => {
  await page.getByRole("combobox", { name: new RegExp(`^${filter}`) }).click();
  for (const name of names) await page.getByRole("option", { name, exact: true }).click();
  await page.keyboard.press("Escape");
};

flow("feed.list", { server: "empty" }, async ({ page, phone, go }) => {
  await page.addInitScript(() => {
    globalThis.shift = 0;
    new PerformanceObserver((l) => { for (const e of l.getEntries()) globalThis.shift += e.value; }).observe({ type: "layout-shift", buffered: true });
  });
  const asked = [];
  page.on("request", (r) => { if (/^\/(activity|api\/feed)$/.test(new URL(r.url()).pathname)) asked.push(r.resourceType()); });
  await openList(page, go, url());
  await total(page, 50);
  await counts(page, "50+", "at least 50"); // there are more, and no number for all of them
  const shift = await page.evaluate(() => globalThis.shift);
  assert.ok(shift < 0.05, `layout shift ${shift}`);
  assert.deepEqual(asked, ["document"], "one request brings the page and its rows");

  // One sentence for each kind, and its record.
  const moved = fs.readdirSync(path.dirname(logOf(main.ws))).flatMap((f) => fs.readFileSync(path.join(path.dirname(logOf(main.ws)), f), "utf8").trim().split("\n").map((l) => JSON.parse(l))).find((l) => l.due);
  const [year, month, date] = moved.due.to.split("-");
  const due = `${Number(date)} ${"Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")[month - 1]}${moved.at.startsWith(year) ? "" : ` ${year}`}`;
  const EVENTS = [
    ["11:48", "Task", 'ATLAS-139 "Duplicate refund on retry" closed', "Agent", "/tasks?task=T-0001"],
    ["11:02", "Review", 'Answered "Ship the NOVA rate table before or after the freeze?": After', "Me", "/review?tab=history&item=question%3AQ-nova0001"],
    ["09:12", "Session", '"Retry payouts after bank timeout" started', "Agent", "/sessions?session=claude-code:c1a0de00-0000-4000-8000-000000000001"],
    ["08:40", "Release", "Dodd core 0.61.0 installed", "", "/system?tab=versions"],
    ["07:00", "Job", "daily-brief ran", "Job", "/system?job=daily-brief&run="],
    ["03:00", "Job", "ledger-check failed: The report folder can't be read", "Job", "/system?job=ledger-check&run="],
    ["02:00", "Job", "backup-nightly ran", "Job", "/system?job=backup-nightly&run="],
    ["18:30", "Roadmap", 'Step "Retry payouts" moved to Done', "Agent", "/roadmaps/payments-2027#stream-core"],
    ["16:10", "Inbox", 'Note captured "Talking points for the NOVA checkout review"', "Me", "/inbox?note=inbox%2Fnova-review.md"],
    ["15:05", "Mission", '"Refund flow cleanup" moved to Active', "Agent", "/missions/2026-12-01-refund-flow"],
    ["14:05", "Review", 'Approved lesson "Confirm webhook signatures"', "Me", "/review?tab=history&item=lesson%3Aconfirm-webhook-signatures"],
    ["11:20", "Task", `NOVA-88 "Rate table for the new year" due date moved to ${due}`, "Me", "/tasks?task=T-0002"],
  ];
  for (const [i, [time, type, words, who, href]] of EVENTS.entries()) {
    const said = await rows(page).nth(i).evaluate((e) => ["time", ".dodd-tag", "[data-part='name']", "[data-part='cell']"].map((s) => e.querySelector(s).textContent.replace(/\s+/g, " ").trim()));
    assert.deepEqual(said, [time, type, words, who]);
    assert.ok((await links(page).nth(i).getAttribute("href")).startsWith(href), words);
  }
  const colours = await rows(page).locator(".dodd-owner-mark").evaluateAll((all) => all.map((e) => getComputedStyle(e).color));
  assert.deepEqual([colours.length > 3, new Set(colours).size], [true, 1], "who did it has one colour for me, an agent and a job");
  const gone = row(page, "Old retry flag");
  assert.deepEqual([await gone.locator("a").count(), await text(gone)], [0, '09:30 Task ORBIT-12 "Old retry flag" moved to the trash Command line']);
  assert.equal(await rows(page).locator("a, button").count(), 49, "one row is one link");
  const heads = await page.locator(".feed").getByRole("heading", { level: 2 }).allTextContents();
  assert.deepEqual(heads.slice(0, 2), ["Today", "Yesterday"]);
  assert.match(heads[2], /^\d{1,2} [A-Z][a-z]{2}( \d{4})?$/);
  await expectAccessible(page);
  if (!phone) return expectKeyboard(page, ".feed");

  // Two lines: time, type and who, then the sentence. All of it opens the record.
  const at = await rows(page).first().evaluate((e) => ["time", ".dodd-tag", "[data-part='cell']", "[data-part='name']"].map((s) => { const r = e.querySelector(s).getBoundingClientRect(); return (r.top + r.bottom) / 2; }));
  assert.ok(Math.abs(at[0] - at[1]) < 3 && Math.abs(at[1] - at[2]) < 3 && at[3] > at[0] + 10, JSON.stringify(at));
  // The link's box is its words; what it covers is the row, as the press on its corner shows.
  await expectTargets(page, { scope: ".feed", allow: ".dodd-row" });
  assert.ok(Math.min(...await rows(page).evaluateAll((all) => all.map((e) => e.getBoundingClientRect().height))) >= 44);
  const box = await rows(page).first().boundingBox();
  await page.touchscreen.tap(box.x + box.width - 6, box.y + 6);
  await openedRow(page, ".feed");
  assert.equal(new URL(page.url()).pathname, "/tasks");
});

flow("feed.records", desktop, async ({ page, go }) => {
  // What each kind of row opens, as the page shows it. Review does not list lessons or questions in its history yet.
  for (const [words, address, there] of [
    ["closed", "/tasks?task=T-0001", "Duplicate refund on retry"],
    ["Retry payouts after", "/sessions?session=claude-code:c1a0de00-0000-4000-8000-000000000001", "Retry payouts after bank timeout"],
    ["installed", "/system?tab=versions", "Dodd core"],
    ["ledger-check", "/system?job=ledger-check&run=", "Run of"],
    ["Step", "/roadmaps/payments-2027#stream-core", "Core"],
    ["Talking points", "/inbox?note=inbox/nova-review.md", "Talking points for the NOVA checkout review"],
    ["Refund flow", "/missions/2026-12-01-refund-flow", "Refund flow cleanup"],
  ]) {
    await go(url());
    await row(page, words).locator("a").click();
    await openedRow(page, ".feed");
    await eventually(() => assert.ok(decodeURIComponent(page.url().slice(main.base.length)).startsWith(address), `${words}: ${page.url()}`));
    await page.locator("main").getByText(there).first().waitFor();
  }
});

flow("feed.address", desktop, async ({ page, go }) => {
  const reads = [];
  page.on("request", (r) => { if (r.url().includes("_rsc=") && new URL(r.url()).pathname === "/activity") reads.push(r.url()); });
  await page.clock.install();
  await go(url());
  await total(page, 50);
  await page.clock.pauseAt(Date.now() + 60_000); // stands still, so a slow machine makes no pause between two letters
  await search(page).pressSequentially("nova");
  assert.deepEqual([query(page), reads], ["?q=nova", []], "nothing is read while somebody types");
  await page.clock.resume();
  await total(page, 43);
  assert.equal(reads.length, 1, "it reads once, when typing pauses");
  assert.deepEqual([query(page), await search(page).inputValue(), await focused(page)], ["?q=nova", "nova", "Search the feed"]);

  await tick(page, "Type", "Review", "Inbox");
  await total(page, 2);
  assert.equal(query(page), "?q=nova&type=review,inbox");
  await counts(page, "2");
  await page.getByRole("combobox", { name: /^Type/ }).getByText("2", { exact: true }).waitFor();
  await page.reload();
  await total(page, 2);
  assert.equal(await search(page).inputValue(), "nova", "a reload shows the same");
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await total(page, 50);
  assert.deepEqual([query(page), await search(page).inputValue()], ["", ""]);

  await tick(page, "Project", "No project");
  await eventually(async () => assert.deepEqual([query(page), (await rows(page).allInnerTexts()).some((t) => t.includes("ATLAS-139"))], ["?project=none", false]));
  await go(url("?project=ORBIT&who=agent"));
  await total(page, 3);

  // Show more in place, and Back to one of several rows with the same record.
  await go(url());
  await page.getByRole("button", { name: "Show more" }).click();
  await total(page, 100);
  await counts(page, "100+", "at least 100");
  assert.equal(query(page), "?limit=100");
  const link = links(page).nth(80);
  await link.scrollIntoViewIfNeeded();
  const was = [await link.getAttribute("data-event"), await page.locator(".page-container").evaluate((e) => e.scrollTop)];
  await link.click();
  await openedRow(page, ".feed");
  await page.goBack();
  await eventually(async () => assert.deepEqual(await page.evaluate(() => [document.activeElement.dataset.event, document.querySelector(".page-container").scrollTop]), was));
  await total(page, 100);
  // With the key: a press where the button was counts as the second one of a double click for half a second.
  await page.getByRole("button", { name: "Show more" }).press("Enter");
  await page.getByText("That's everything").waitFor();
  const all = await rows(page).count();
  await counts(page, `${all} of ${all}`); // now the number of all is known

  // Old addresses.
  for (const [old, now] of [["/activity?days=1", "?since=24h"], ["/activity?days=30&area=decision", "?since=30d&type=review"], ["/system?tab=activity&days=7&area=task", "?since=7d&type=task"], ["/system?tab=activity", ""]]) {
    await go(`${main.base}${old}`);
    await eventually(() => assert.deepEqual([new URL(page.url()).pathname, query(page)], ["/activity", now]));
  }
});

flow("feed.range", desktop, async ({ page, go }) => {
  await go(url("?since=24h"));
  await page.getByText("Since yesterday", { exact: true }).waitFor();
  assert.ok((await rows(page).count()) < 13);
  await go(url("?since=7d&type=task"));
  await page.getByText("The last 7 days", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Clear: The last 7 days" }).click();
  await total(page, 50);
  assert.deepEqual([query(page), await page.getByText("The last 7 days").count()], ["?type=task", 0]);
});

flow("feed.new-events", { server: "empty" }, async ({ page, phone, go }) => {
  await restoring(async () => {
    const follows = page.waitForResponse((r) => r.url().endsWith("/api/feed/events"));
    await go(url());
    await follows;
    const scroller = page.locator(phone ? ".app" : ".page-container");
    const arrives = async (words) => { add(words); await row(page, words).waitFor({ state: "attached" }); };
    // At the very top, where the browser itself would let the rows move down.
    const held = row(page, "daily-brief");
    if (!phone) {
      await held.hover();
      const was = await topOf(held);
      await arrives("While the pointer is on a row");
      assert.equal(await topOf(held), was, "the row under the pointer");
      assert.equal(await held.evaluate((e) => e.matches(":hover")), true);
      await page.mouse.move(5, 5);
    }
    await scroller.evaluate((e) => { e.scrollTop = 0; });
    await held.locator("a").evaluate((e) => e.focus({ preventScroll: true }));
    const [name, top] = [await focused(page), await topOf(held)];
    await arrives("While a row has the focus");
    assert.deepEqual([await focused(page), await topOf(held)], [name, top], "the row with the focus");
    // Further down, with neither: what is read stays.
    await held.locator("a").evaluate((e) => e.blur());
    await scroller.evaluate((e) => { e.scrollTop = 1200; });
    const read = rows(page).nth(24);
    const id = await read.locator("a").getAttribute("data-event");
    const same = page.locator(".dodd-row", { has: page.locator(`[data-event="${id}"]`) });
    const y = await topOf(same);
    await arrives("While somebody reads");
    assert.equal(await topOf(same), y, "the rows in view");
    // At the top and with nobody on a row, the new one is simply there.
    await scroller.evaluate((e) => { e.scrollTop = 0; });
    await arrives("And one more");
    assert.match(await text(rows(page).first()), /And one more/);
  });
  // A list that does not fill the page can't be scrolled.
  await restoring(async () => {
    await go(url("?q=points"));
    await total(page, 1);
    const only = rows(page).first();
    await only.locator("a").focus();
    const was = await topOf(only);
    add("More points");
    await total(page, 2);
    assert.equal(await topOf(rows(page).nth(1)), was);
  });
});

// A sentence is cut after two lines: the title gives way, not what happened. A wide list shows all of it.
flow("feed.long-title", { server: "empty" }, ({ page, phone, go }) => restoring(async () => {
  const long = "A title that goes on for as long as anybody could type it and a bit further still, until nobody reads it";
  writeTask(main.ws, 90, { key: "ATLAS-190", title: long, project: "ATLAS" });
  try {
    const line = { at: new Date().toISOString(), actor: "claude", via: "mcp" };
    for (const one of [{ kind: "task.edited", ref: "T-0090", title: "T-0090", detail: "notes" }, { kind: "inbox.archived", ref: "inbox/long.md", title: long, detail: "a second copy" }]) fs.appendFileSync(logOf(main.ws), `${JSON.stringify({ ...line, ...one })}\n`);
    await go(url("?q=goes%20on"));
    await total(page, 2);
    const [task, note] = [row(page, "ATLAS-190"), row(page, "Note archived")];
    assert.equal(await task.locator("[data-part='name']").textContent(), `ATLAS-190 "${long}" changed: notes`, "all of it is there");
    assert.equal(await note.locator("a").count(), 0, "a note that is gone has no link");
    for (const width of phone ? [390, 360] : [1440, 1000, 800]) {
      await page.setViewportSize({ width, height: 844 });
      const cut = (one) => one.locator("[data-part='title']").evaluate((e) => e.scrollHeight > e.clientHeight + 1);
      assert.deepEqual([await cut(task), await cut(note)], [false, false], `${width}: what happened can be seen`);
      const seen = async (as) => (await task.locator(`[data-as='${as}']`).boundingBox()).width > 1;
      assert.deepEqual([await seen("rest"), await seen("end")], [!phone, width === 1440], `${width}: as much of the title as there is room for`);
    }
    await expectNotClipped(page);
    await expectAccessible(page);
  } finally {
    fs.rmSync(fileOf(main.ws, 90), { force: true });
  }
}));

/** What a reader has before them: the first row in view, by its event, and where it stands. */
const inView = (page, phone) => page.evaluate((s) => {
  const top = document.querySelector(s).getBoundingClientRect().top;
  const row = [...document.querySelectorAll(".feed .dodd-row")].find((r) => r.getBoundingClientRect().top >= top);
  return [row.querySelector("a").dataset.event, Math.round(row.getBoundingClientRect().top)];
}, phone ? ".app" : ".page-container");
const scrollTo = (page, phone, to) => page.locator(phone ? ".app" : ".page-container").evaluate((e, y) => { e.scrollTop = y; }, to);
const byEvent = (page, id) => page.locator(".feed .dodd-row", { has: page.locator(`[data-event="${id}"]`) });

const arrive = async (page, n, words) => { for (let i = 0; i < n; i++) add(`${words} ${i}`); await row(page, `${words} ${n - 1}`).waitFor({ state: "attached" }); };
/** Opens the page and waits until it follows the log. */
const follow = async (page, go, at) => {
  const follows = page.waitForResponse((r) => r.url().endsWith("/api/feed/events"));
  await go(url(at));
  await follows;
};

// After "Show more", before anything else is touched.
flow("feed.place-after-more", { server: "empty" }, ({ page, phone, go }) => restoring(async () => {
  await follow(page, go);
  await total(page, 50);
  const more = page.getByRole("button", { name: "Show more" });
  await more.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300); // the browser's own scroll events are over
  await more.press("Enter");
  await total(page, 100);
  const was = await inView(page, phone);
  await arrive(page, 1, "After more");
  assert.deepEqual(await inView(page, phone), was);
}));

// New rows don't push out the last ones: the one with the focus, and the ones somebody has come down to.
flow("feed.place-at-the-end", { server: "empty" }, ({ page, phone, go }) => restoring(async () => {
  await follow(page, go);
  await total(page, 50);
  const last = links(page).last();
  const id = await last.getAttribute("data-event");
  await last.focus();
  const top = await topOf(byEvent(page, id));
  await arrive(page, 1, "One pushes");
  assert.deepEqual([await page.evaluate(() => document.activeElement.dataset.event), await byEvent(page, id).count()], [id, 1], "the last row is still there, with the focus");
  assert.equal(await topOf(byEvent(page, id)), top);
  await page.evaluate(() => document.activeElement.blur());
  const was = await inView(page, phone);
  await arrive(page, 25, "Many push");
  assert.deepEqual(await inView(page, phone), was, "25 at once");
  // More than a page at once: the rows between are read too, so nothing is left out unseen.
  await arrive(page, 60, "A flood");
  assert.deepEqual(await inView(page, phone), was, "60 at once");
  const times = await page.locator(".feed .dodd-row time").evaluateAll((all) => all.map((t) => t.dateTime));
  assert.deepEqual(times, [...times].sort().reverse());
  assert.equal(await rows(page).filter({ hasText: /One pushes|Many push|A flood/ }).count(), 86);
  // Read anew, the limit counts again.
  await go(url());
  await total(page, 50);
}));

// The room that a short list got below goes when it is not needed.
flow("feed.place-room", { server: "empty" }, ({ page, go }) => restoring(async () => {
  await follow(page, go, "?q=points");
  await total(page, 1);
  await links(page).first().focus();
  await arrive(page, 4, "More points");
  const room = () => page.locator(".feed").evaluate((e) => e.style.paddingBlockEnd);
  assert.notEqual(await room(), "");
  await search(page).fill("nova");
  await total(page, 43);
  assert.equal(await room(), "");
}));

flow("feed.back-after-events", desktop, async ({ page, go }) => {
  await restoring(async () => {
    await go(url());
    await scrollTo(page, false, 800);
    const link = links(page).nth(20);
    await link.click();
    await openedRow(page, ".feed");
    add("While a record was open");
    await page.goBack();
    await row(page, "While a record was open").waitFor({ state: "attached" });
  });
});

flow("feed.slow-answers", desktop, async ({ page, go }) => {
  await page.route((u) => u.pathname === "/activity" && u.searchParams.has("_rsc"), async (r) => {
    await new Promise((done) => setTimeout(done, 700));
    await r.continue().catch(() => {});
  });
  const settled = async (n) => {
    await total(page, n);
    await eventually(async () => assert.equal(await page.locator(".feed").getAttribute("aria-busy"), "false"));
  };
  for (const change of [async () => { await page.keyboard.type("x"); await page.keyboard.press("Backspace"); }, () => page.keyboard.type(" ")]) {
    await go(url());
    await total(page, 50);
    await search(page).fill("nova");
    await page.waitForTimeout(500); // the read is under way
    await change();
    await settled(43);
  }
});

flow("feed.midnight", desktop, async ({ page, go }) => {
  const heads = () => page.locator(".feed").getByRole("heading", { level: 2 }).allTextContents();
  await page.clock.install();
  await go(url());
  assert.deepEqual((await heads()).slice(0, 2), ["Today", "Yesterday"]);
  await page.clock.fastForward("24:00:00");
  await eventually(async () => assert.equal((await heads())[0], "Yesterday"));
  assert.match((await heads())[1], /^\d+ [A-Z]/);
});

flow("feed.end", desktop, async ({ page, go }) => {
  const file = logOf(main.ws);
  await restoring(async () => {
    const many = Array.from({ length: 520 }, (_, i) => JSON.stringify({ at: new Date(Date.now() - 60_000 - i * 1000).toISOString(), kind: "inbox.captured", ref: `inbox/m-${i}.md`, title: `Many ${i}` }));
    fs.appendFileSync(file, `${many.join("\n")}\n`);
    await go(url("?limit=450"));
    await total(page, 450);
    await page.getByRole("button", { name: "Show more" }).press("Enter");
    await total(page, 500);
    await page.getByText(/These are the newest 500 events/).waitFor();
    assert.match(await focused(page), /newest 500 events/);
  });
});

flow("feed.states", { server: "empty" }, async ({ page, phone, go }) => {
  await go(url("?q=nothing-has-this"));
  await page.getByText("No events match these filters").waitFor();
  await counts(page, "0");
  await page.getByRole("button", { name: "Clear filters" }).click();
  await total(page, 50);
  assert.deepEqual([query(page), await focused(page)], ["", "Search the feed"]);

  // A value that a filter doesn't have is named, and not left out without a word.
  await go(url("?type=nonsense&project=GONE"));
  await page.getByText('No events match these filters. Type has no "nonsense". Project has no "GONE".').waitFor();

  // "Me" is known only since the log says how a line came in.
  await go(url("?who=me&type=mission"));
  const since = new Date(Date.now() - 5 * 86_400_000 + (NOON < -12 ? NOON + 12 : NOON) * 3600_000);
  const day = `${since.getUTCDate()} ${since.toLocaleDateString("en-US", { month: "short", timeZone: "UTC" })}`;
  await page.getByText(new RegExp(`^No events by you\\. Dodd records who did something only since ${day}( \\d{4})?\\.$`)).waitFor();

  // A workspace where nothing happened yet.
  for (const [address, words] of [["", "No events yet"], ["?since=7d", "Nothing happened in this range"], ["?who=me", "No events by you. Dodd records who did something only for newer events."]]) {
    await go(`${nothing.base}/activity${address}`);
    await page.getByText(words, { exact: true }).waitFor();
  }

  await go(url("?who=me&q=nothing-has-this"));
  await page.getByText("No events match these filters").waitFor();

  // A source that can't be read is named, in the words of the feed's data, and the others stay.
  const receipt = path.join(main.ws, ".dodd", "updates", "history", "b.json");
  const settings = path.join(main.ws, "content", "tasks", "settings.yaml");
  const before = fs.existsSync(settings) ? fs.readFileSync(settings) : null;
  fs.writeFileSync(receipt, "{");
  fs.writeFileSync(settings, "projects: [\n");
  try {
    await go(url());
    const alert = page.locator(".feed").getByRole("status").filter({ hasText: "can't be read" }).first();
    await alert.waitFor();
    assert.match(await alert.textContent(), /Some of this page can't be read: Releases, Task settings/);
    await page.locator(".feed").locator("summary", { hasText: "2 sources" }).press("Enter"); // an alert refuses the pointer at first
    await page.getByText("The task settings can't be read, so closed tasks, states and projects may show wrongly.").waitFor();
    await total(page, 50);
    if (phone) await expectAccessible(page);
    // Every row that is known is there, and how many there are is not.
    await go(url("?limit=500"));
    await page.getByText("That's everything").waitFor();
    await counts(page, String(await rows(page).count()));
  } finally {
    if (before) fs.writeFileSync(settings, before);
    else fs.rmSync(settings);
    fs.rmSync(receipt);
  }
  await page.getByText("Some of this page can't be read").first().waitFor({ state: "detached" }); // the page follows that folder

  // No network: what was read stays, also when something else is chosen.
  await go(url());
  await total(page, 50);
  await page.context().setOffline(true);
  await search(page).fill("nova");
  await page.getByText("Dodd isn't answering. If it doesn't come back in a minute, start Dodd again. These are the events from before.").waitFor();
  await total(page, 50);
  assert.equal(await search(page).inputValue(), "nova");
  await page.context().setOffline(false);
  await page.getByRole("button", { name: "Retry" }).press("Enter"); // an alert refuses the pointer at first: it may have come under it
  await total(page, 43);
  assert.equal(await page.getByText("Dodd isn't answering").count(), 0);
});

flow("feed.first-load", desktop, async ({ page }) => {
  // The page is sent before the feed is read: the toolbar works and the rows have their place.
  const html = new TextDecoder();
  let sent = "";
  for await (const part of (await fetch(url())).body) {
    sent += html.decode(part, { stream: true });
    if (sent.includes("Loading events")) break;
  }
  assert.ok(sent.includes("Search the feed") && !sent.includes("Duplicate refund"));
  await page.goto(url("?type=job"), { waitUntil: "commit" });
  await total(page, 3);
});

flow("feed.widths", { ...desktop, timeout: 180_000 }, async ({ page, go }) => {
  await go(url("?since=30d&type=task,job"));
  await expectWidths(page);
  await page.setViewportSize({ width: 360, height: 800 });
  await page.getByRole("button", { name: /^Filters/ }).click();
  await expectNotClipped(page);
  assert.ok(await page.locator(".dodd-page .dodd-toolbar [data-part='end'] > [data-part='count']").isVisible(), "a phone shows the number under the open filters");
});

// A row that new events pushed out is still there after Back, with the focus, and where it stood.
for (const n of [3, 15]) flow(`feed.back-to-a-kept-row-${n}`, { server: "empty" }, ({ page, phone, go }) => restoring(async () => {
  await follow(page, go);
  await total(page, 50);
  const link = links(page).nth(44);
  const id = await link.getAttribute("data-event");
  await link.evaluate((e) => e.scrollIntoView({ block: "center" }));
  await page.waitForTimeout(300); // the browser's own scroll events are over
  await arrive(page, n, "While reading");
  const top = await topOf(byEvent(page, id));
  if (phone) await byEvent(page, id).locator("a").tap();
  else await byEvent(page, id).locator("a").click();
  await openedRow(page, ".feed");
  await page.goBack();
  const stands = async () => assert.deepEqual([await page.evaluate(() => document.activeElement?.dataset.event), await byEvent(page, id).count() && await topOf(byEvent(page, id))], [id, top]);
  await eventually(stands);
  await arrive(page, 1, "After Back");
  await stands();
}));

// A job that runs again: its row moves to the top, and whoever reads stays where they are.
flow("feed.job-again", desktop, async ({ page, go }) => {
  const other = await serve("again", NOON < -12 ? NOON + 12 : NOON);
  const child = `import(process.argv[1]).then(({ openRunStore }) => { const s = openRunStore(process.argv[2]); const at = new Date().toISOString(); s.finishRun(s.startRun({ jobName: "daily-brief", trigger: "cron", startedAt: at, scheduledAt: at }), { status: "success", exitCode: 0, durationMs: 1, endedAt: at, costUsd: 0 }); s.close(); })`;
  const run = () => {
    const done = spawnSync(process.execPath, ["--import", "tsx", "-e", child, pathToFileURL(path.resolve(app, "../../packages/run-state/src/store.ts")).href, path.join(other.ws, ".dodd", "jobs", "run-state.db")], { cwd: app, encoding: "utf8", windowsHide: true });
    assert.equal(done.status, 0, done.stderr);
  };
  const job = row(page, "daily-brief");
  const time = () => job.locator("time").getAttribute("datetime");
  // Each of these leads to a task, so it can have the focus.
  const comment = (title) => fs.appendFileSync(logOf(other.ws), `${JSON.stringify({ at: new Date().toISOString(), kind: "task.comment", ref: "T-0001", title: `T-0001 ${title}`, detail: "me: noted", actor: "dashboard", via: "page" })}\n`);
  const place = (el) => el.evaluate((e) => e.isConnected && Math.round(e.getBoundingClientRect().top));
  try {
    run();
    for (const [who, on, stays] of [
      ["nobody on a row, and it is the first in view", 0, 1],
      ["the pointer is on it", 2, 0],
      ["it has the focus", 2, 0],
      ["the row above it has the focus", 2, 1],
    ]) {
      for (let i = 0; i < 20; i++) comment(`${who} ${i}`);
      await page.mouse.move(5, 5);
      const follows = page.waitForResponse((r) => r.url().endsWith("/api/feed/events"));
      await go(`${other.base}/activity`);
      await follows;
      const index = await rows(page).evaluateAll((all) => all.findIndex((r) => r.textContent.includes("daily-brief")));
      await job.evaluate((e, above) => { const page = e.closest(".page-container"); page.scrollTop += e.getBoundingClientRect().top - page.getBoundingClientRect().top - above * e.offsetHeight; }, on);
      await page.waitForTimeout(300);
      if (who.startsWith("the pointer")) await job.hover();
      if (who.startsWith("it has")) await job.locator("a").evaluate((e) => e.focus({ preventScroll: true }));
      if (who.startsWith("the row above")) await links(page).nth(index - 1).evaluate((e) => e.focus({ preventScroll: true }));
      const focus = await focused(page);
      // The first row in view; where that is the job itself, the one after it.
      const held = await rows(page).nth(index - on + stays).elementHandle();
      const [was, ran] = [await place(held), await time()];
      assert.ok(was > 0 && was < 400, `${who}: ${was}`);
      run();
      comment(`${who}: and again`);
      await eventually(async () => assert.notEqual(await time(), ran));
      assert.equal(await place(held), was, who);
      if (focus) assert.equal((await focused(page)).split(" ran")[0], focus.split(" ran")[0], who);
    }
  } finally {
    other.stop();
  }
});

// A day with 40 agents' sessions and a job that runs every minute: the first screen says what happened.
flow("feed.busy", { server: "empty" }, async ({ page, phone, go }) => {
  const east = NOON < -12 ? NOON + 12 : NOON;
  const busy = await serve(phone ? "busy-phone" : "busy", east, true, "busy");
  try {
    const all = async (query = "") => {
      await openList(page, go, `${busy.base}/activity${query}`);
      return rows(page).evaluateAll((list) => list.map((r) => ({ says: r.querySelector("[data-part='name']").textContent.replace(/\s+/g, " ").trim(), href: r.querySelector("a")?.getAttribute("href") ?? null, who: r.querySelector("[data-part='cell']").textContent, type: r.querySelector(".dodd-tag").textContent, red: r.querySelector(".dodd-status")?.textContent ?? null })));
    };
    const list = await all();
    const today = list.filter((r) => r.type === "Session");
    // Six titles from the agents' files and one from the session's own log; the other 33 are counted, for each six hours.
    const [named, several] = [today.filter((r) => r.says.startsWith('"')), today.filter((r) => /^\d+ sessions? started/.test(r.says))];
    assert.deepEqual(named.map((r) => r.says).sort(), ['"Check the webhook signatures of the sandbox" started', '"Find out why the refund mail is sent twice" started', '"Fix the flaky test" started', '"Payout limits for new shops" started', "\"Reconcile the ledger with the bank's file of yesterday\" started", '"Rename the flag" started', '"Retry payouts after bank timeout" started', '"Write the runbook for the NOVA rate table" started']);
    assert.deepEqual(named.filter((r) => !r.href).map((r) => r.says), []);
    assert.equal(named.find((r) => r.says.includes("Payout limits")).href, `/library?item=${encodeURIComponent("missions/2026-12-01-refund-flow/sessions/2026-12-20-payout-limits/summary.md")}`);
    const alone = today.length - named.length - several.length;
    assert.ok(several.length >= 1 && several.length <= 3 && alone <= 1, JSON.stringify(today.map((r) => r.says)));
    assert.equal(several.reduce((n, r) => n + Number.parseInt(r.says, 10), alone), 33);
    for (const r of several) assert.match(r.says, /^\d+ sessions started in avery\/atlas since \d\d:\d\d$/);

    // 57 failures with the same words are one row for a span, the other one stands beside them, and so do the good runs.
    const poll = list.filter((r) => r.says.startsWith("queue-poll"));
    const failed = poll.filter((r) => r.red);
    const same = failed.filter((r) => r.says.endsWith(": exit 1"));
    assert.equal(same.reduce((n, r) => n + Number(/failed (\d+)/.exec(r.says)?.[1] ?? 1), 0), 57);
    assert.ok(same.length <= 2 && same.every((r) => r.href === "/system?job=queue-poll" || r.href.includes("&run=")), JSON.stringify(same));
    assert.equal(failed.filter((r) => r.says === "queue-poll failed: The queue answered 503").length, 1);
    assert.equal(poll.filter((r) => !r.red).reduce((n, r) => n + Number(/ran (\d+) times/.exec(r.says)?.[1] ?? 1), 0), 13 * 60 + 1);

    // Records have the names of their own pages, states their words, and the owner is "Me".
    const find = (words) => list.find((r) => r.says.includes(words));
    assert.equal(find("moved to On hold").says, '"Refund flow cleanup" moved to On hold');
    assert.equal(find("moved to Waiting").says, 'ORBIT-44 "Dead-letter replay backoff" moved to Waiting');
    assert.equal(find("commented on").says, 'codex commented on NOVA-88 "Rate table for the new year": Rates checked: the rates.csv of the new year has two rows for the same country, and the second one wins without a word in the log…');
    assert.deepEqual([find("Answered").who, find("moved to Waiting").who], ["Me", "Me"]);

    // What happened stands on the first screen: no row there is a number, and none is said twice.
    const height = await page.evaluate(() => innerHeight);
    const seen = await rows(page).evaluateAll((every, h) => every.filter((r) => r.getBoundingClientRect().bottom <= h).map((r) => r.querySelector("[data-part='name']").textContent), height);
    assert.ok(seen.length >= (phone ? 6 : 12), `${seen.length} rows`);
    assert.deepEqual([seen.filter((s) => /^Session [\da-f]{8}/.test(s)).length <= alone, new Set(seen).size], [true, seen.length], seen.join("\n"));

    // Who asks for sessions, or searches, finds each one.
    assert.equal((await all("?type=session&limit=100")).length, 41);
    assert.equal((await all("?q=avery/atlas")).filter((r) => /^Session \d{8} started in avery\/atlas$/.test(r.says)).length, 33);
    assert.equal((await all("?who=me")).length, 6);
    await expectAccessible(page);
    if (phone) return;

    // The exact time: under the mouse, for the keyboard and as the description of the link; the row shows the clock alone.
    await all();
    const first = rows(page).first();
    const clock = first.locator("time");
    const box = await clock.boundingBox();
    assert.ok(await clock.evaluate((e) => { const one = document.createElement("span"); one.textContent = "00:00"; e.append(one); const w = one.getBoundingClientRect().width; one.remove(); return Math.abs(w - e.getBoundingClientRect().width) < 1; }), "five characters wide");
    const tip = first.locator(".dodd-tip");
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await tip.waitFor({ state: "visible" });
    assert.match(await tip.innerText(), /^\d{1,2} [A-Z][a-z]{2} \d{4}, \d\d:\d\d$/);
    assert.equal(await links(page).first().getAttribute("aria-describedby"), await tip.getAttribute("id"));
    // It is still the row that is pressed there.
    const to = await links(page).first().getAttribute("href");
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForURL((u) => u.pathname === new URL(to, busy.base).pathname || u.pathname !== "/activity");
  } finally {
    busy.stop();
  }
});

flow("feed.searching", { server: "empty" }, async ({ page, go }) => {
  await openList(page, go, url());
  await total(page, 50);
  let answer;
  const waits = new Promise((done) => { answer = done; });
  await page.route((u) => u.pathname === "/activity" && u.searchParams.has("_rsc"), async (route) => { await waits; await route.continue(); });
  const sign = page.locator(".feed-searching");
  assert.equal(await sign.textContent(), "");
  const top = await topOf(rows(page).first());
  await search(page).fill("refund");
  await eventually(async () => assert.equal(await sign.textContent(), "Searching…"));
  assert.ok(await sign.isVisible());
  assert.deepEqual([await rows(page).count(), await topOf(rows(page).first())], [50, top], "the rows of before stay where they are");
  const [words, count1] = [await sign.boundingBox(), await page.locator(".feed summary, .feed .dodd-disclosure > [data-part='header']").first().boundingBox()];
  assert.ok(words.x + words.width <= page.viewportSize().width && words.y >= count1.y - 4, "beside the first day");
  await expectAccessible(page);
  answer();
  await eventually(async () => assert.equal(await sign.textContent(), ""));
  await eventually(async () => assert.ok((await rows(page).count()) < 50));
});

// A clock on which it is already tomorrow, or still yesterday: the days are its own.
flow("feed.zone", desktop, async ({ page, go }) => {
  const hour = new Date().getUTCHours();
  const east = hour >= 11 ? 14 : -12;
  const other = await serve("zone", east);
  try {
    const add2 = (at, title) => fs.appendFileSync(path.join(other.ws, ".dodd", "activity", `${at.toISOString().slice(0, 7)}.jsonl`), `${JSON.stringify({ at: at.toISOString(), kind: "inbox.captured", ref: "inbox/x.md", title })}\n`);
    const local = Math.floor((Date.now() + east * 3600_000) / 86_400_000) * 86_400_000 - east * 3600_000;
    assert.notEqual(new Date(Date.now() + east * 3600_000).getUTCDate(), new Date().getUTCDate(), "the date differs from UTC");
    add2(new Date(local + 60_000), "Just after midnight");
    add2(new Date(local - 60_000), "Just before midnight");
    await go(`${other.base}/activity?q=midnight`);
    await total(page, 2);
    const groups = await page.locator(".feed details").allInnerTexts();
    assert.deepEqual(groups.map((g) => g.replace(/\s+/g, " ").trim()), ['Today 00:01 Inbox Note captured "Just after midnight"', 'Yesterday 23:59 Inbox Note captured "Just before midnight"']);
  } finally {
    other.stop();
  }
});
