// The tabs that a project brings itself: a report and an app, each in its closed frame, over a workspace whose files change here.
// What they read, with each source missing, damaged and not allowed: scripts/project-own-tabs.selftest.ts. The isolation of the frame is
// ops/scripts/project-isolation.acceptance.mjs.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import playwright from "playwright-core";
import { dashboardEnv, launchBrowser, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { APP, MANIFEST, QUESTION, REPORT, VIEW, app, approveApp, manifestWith, report, writeOwnTabs } from "../fixtures/own-tabs.mjs";
import { writeProjects } from "../fixtures/projects.mjs";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { expectAccessible, focused } from "../lib/list-page.mjs";
import { eventually, inTime, settle, visit } from "../lib/page.mjs";
import { VIEWPORTS, flow } from "../lib/spec.mjs";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-own-tabs-")));
const ws = path.join(root, "ws");
const put = (rel, text) => {
  fs.mkdirSync(path.dirname(path.join(ws, rel)), { recursive: true });
  fs.writeFileSync(path.join(ws, rel), text);
};
const desktop = { server: "empty", kinds: ["desktop"] };
let dashboard;
before(async () => {
  writeProjects(ws);
  put("dodd.config.yaml", "moduleRoots: []\n");
  writeOwnTabs({ put });
  const homes = Object.fromEntries(["CLAUDE_CONFIG_DIR", "CODEX_HOME", "AGY_HOME", "ANTIGRAVITY_HOME"].map((name) => [name, path.join(root, "homes", name)]));
  for (const dir of Object.values(homes)) fs.mkdirSync(dir, { recursive: true });
  dashboard = await startDashboard({ app: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."), env: dashboardEnv({ home: ws, dist: ".next-e2e", extra: { DODD_WIDGET: "0", ...homes } }) });
});
after(() => {
  dashboard?.stop();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
const url = (tab) => `${dashboard.base}/projects/ATLAS${tab ? `?tab=${tab}` : ""}`;
const body = (page) => page.locator(".dodd-project > [data-part='tab']");
const alert = (page, words) => body(page).locator(".dodd-alert").filter({ hasText: words });
const frame = (page) => page.locator(".dodd-project-document iframe");
const inside = (page) => page.frameLocator(".dodd-project-document iframe");
/** The same once its document has started: while the page loads there are two for a moment. */
const shownIn = (page) => page.frameLocator(".dodd-project-document > [data-ready] > iframe");
const atDocument = (page) => page.evaluate(() => document.activeElement.className.includes("dodd-project-document"));
const dialog = (page) => page.getByRole("dialog");
/**
 * Presses in the frame as the owner does; `took` says whether the document has the press. Linux's lab browser now and then shows a frame that
 * gets no presses (pull request 425): the page gets the press, wakes the frame on it, and the owner presses again. So does the test, once, and
 * says so in the log. A second one in the same test is red, and so is a press that did nothing and that the page did not get.
 */
const presser = (page, count = { lost: 0 }) => {
  return async (target, took, what) => {
    await page.evaluate(() => {
      if (window.pageGot === undefined) window.addEventListener("pointerdown", (e) => { if (e.target instanceof HTMLIFrameElement) window.pageGot = true; }, true);
      window.pageGot = false;
    });
    await target.click();
    const got = await eventually(async () => {
      if (await took()) return "document";
      assert.ok(await page.evaluate(() => window.pageGot), `${what}: nothing happened in the document, and the page did not get the press either`);
      return "page";
    });
    if (got === "document") return;
    assert.equal(++count.lost, 1, `${what}: a second press of this test was lost`);
    console.log(`lost press: the page got it in place of the document (${what}); pressed once more`);
    await page.waitForTimeout(250); // longer than the frame is woken and rests
    await target.click();
    await eventually(async () => assert.ok(await took(), `${what}: the second press did nothing either`));
  };
};
/** Longer than a question refuses a press. */
const settled = (page) => page.waitForTimeout(600);
let touched = 0;
/** Makes the open page read again, as any changed task does. */
const elsewhere = () => put("content/tasks/T-9990-elsewhere.md", `---\nid: T-9990\ntitle: Changed elsewhere ${++touched}\nstatus: todo\nowner: me\ncreated: "2026-12-01T00:00:00Z"\nupdated: "2026-12-01T00:00:00Z"\n---\n`);
/** How tall the frame is, and what is in it. */
const heights = async (page) => {
  const it = await inside(page).locator("html").evaluate((e) => ({ view: innerHeight, body: Math.ceil(e.getBoundingClientRect().height) }));
  return { ...it, window: page.viewportSize().height };
};
const heading = (page) => inside(page).getByRole("heading", { level: 1 });
const tab = async (page, id) => {
  await page.getByRole("navigation", { name: /: tabs$/ }).locator(`a[href$="?tab=${id}"]`).click();
  await page.waitForURL(new RegExp(`tab=${id}$`));
};
/** To another page, from which Back comes to this tab. */
const leave = async (page, phone) => {
  await page.locator(phone ? '.dodd-phone-tabs a[href="/review"]' : '.dodd-rail a[data-page="review"]').click();
  await page.waitForURL("**/review");
};

flow("own.report", { server: "empty" }, async ({ page, phone, go, shot }) => {
  if (phone) await page.setViewportSize({ width: 360, height: 780 });
  put(REPORT, report("Payments audit, December"));
  await go(url("audit"));
  await heading(page).waitFor();
  assert.match((await body(page).innerText()).replace(/\s+/g, " "), /Payments audit · report from the project folder/);
  await expectNotClipped(page, { scope: "main" });
  const reload = await page.getByRole("button", { name: "Reload" }).boundingBox();
  assert.ok(reload.width > reload.height, `the word Reload stays in one piece: ${reload.width} by ${reload.height}`);
  const { width, room } = await frame(page).evaluate((e) => ({ width: e.getBoundingClientRect().width, room: document.documentElement.clientWidth }));
  assert.ok(width > room * 0.7 && width <= room, `the frame is ${width}px of ${room}px`);
  assert.ok(await inside(page).locator("html").evaluate((e) => e.scrollWidth <= e.clientWidth), "a wide table scrolls in its own box");
  if (phone) await expectTargets(page, { scope: ".dodd-project-document" });
  await body(page).locator("summary").filter({ hasText: "File" }).press("Enter");
  await body(page).getByText("SHA-256").waitFor();
  await expectAccessible(page);
  await shot("report");
  if (phone) return;

  // The file changes: the page says so by itself, and keeps what is being read, with what it says about it, until a press.
  const digest = async () => body(page).locator("[data-part='facts'] code").innerText();
  const was = await digest();
  put(REPORT, report("Payments audit, corrected", "<script>draw()</script>"));
  await body(page).getByText("This report has a newer version.").waitFor();
  assert.deepEqual([await heading(page).innerText(), await digest()], ["Payments audit, December", was]);
  // What is said is of the report that is shown: not the newer one's notice, and a time that still counts.
  assert.equal(await alert(page, "This report has a script of its own").count(), 0);
  assert.doesNotMatch(await body(page).locator("[data-part='facts']").textContent(), /unknown/i);
  await page.getByRole("button", { name: "Show it" }).click();
  await eventually(async () => assert.equal(await heading(page).innerText(), "Payments audit, corrected"));
  await alert(page, "This report has a script of its own").waitFor();
  assert.notEqual(await digest(), was);
  assert.equal(await body(page).getByText("This report has a newer version.").count(), 0);
  assert.ok(await atDocument(page), "the focus stays with the report");
  // Nothing changed in it: it stays, with what was scrolled or opened there.
  await inside(page).locator("html").evaluate((e) => { e.dataset.kept = "yes"; });
  elsewhere();
  await page.waitForResponse((r) => r.url().includes("_rsc=") && new URL(r.url()).pathname === "/projects/ATLAS");
  await page.waitForTimeout(500);
  assert.equal(await inside(page).locator("html").getAttribute("data-kept"), "yes");
  await page.getByRole("button", { name: "Reload" }).click();
  await eventually(async () => assert.equal(await inside(page).locator("html").getAttribute("data-kept"), null, "Reload loads it anew"));
  await heading(page).waitFor();

  // Its file is gone, or too large, for a moment: what is being read stays, under a line that says so.
  const whole = fs.readFileSync(path.join(ws, REPORT), "utf8");
  for (const [damage, said] of [[() => fs.rmSync(path.join(ws, REPORT)), "This report file is missing"], [() => put(REPORT, "x".repeat(1_100_000)), "Payments audit can't be shown"]]) {
    await inside(page).locator("html").evaluate((e) => { e.dataset.kept = "yes"; });
    damage();
    await alert(page, said).waitFor();
    assert.equal(await inside(page).locator("html").getAttribute("data-kept"), "yes", said);
    put(REPORT, whole);
    await alert(page, said).waitFor({ state: "detached" });
    assert.equal(await inside(page).locator("html").getAttribute("data-kept"), "yes", "the same file again");
    assert.equal(await body(page).getByText("This report has a newer version.").count(), 0);
  }
});

const fold = "<details><summary>More</summary><div style='height:1800px'></div></details>";
const text = (high) => `<div style='height:${high}px'></div>`;
/**
 * The tests that have tabs of their own in the manifest now, by name. A test has its own files and its own count: one that ran into its time
 * limit goes on, and must not take the tabs or the files of the next one.
 */
const standing = new Map();
const standingTabs = () => put(MANIFEST, manifestWith() + [...standing.values()].flatMap((test) => test.tabs).map((it) => `    - {id: ${it.tab}, label: ${it.label}, path: ${it.path}}\n`).join(""));
/** What a red case says of itself: its name, what the browser said on its page, and a picture of that page. */
const redCase = async (lane, what, error) => {
  const dir = process.env.E2E_OUT;
  if (dir) {
    fs.mkdirSync(dir, { recursive: true });
    await lane.page.screenshot({ path: path.join(dir, `${what.replace(/[^A-Za-z0-9]+/g, "-")}-failed.png`) }).catch(() => {});
  }
  const said = lane.errors.length ? `\n  browser of this page: ${lane.errors.slice(0, 4).join(" | ")}` : "";
  return new Error(`${what}: ${error.message}${said}`, { cause: error });
};
/**
 * Cases that have nothing to do with each other run side by side, so their waits pass at the same time: `count` pages, each with a tab and a
 * report of its own. `see` gets `each(cases)`, in which every page takes the next case that is left, and the list `notRun`, for the names of
 * cases that can't be run because one before them was red. A case is its name and what it does on a page; the first page is the test's own.
 * A red case stops no other: all that were red are thrown together at the end. Every page is in a browser context of its own: a dashboard page keeps a connection open for
 * its news, and one context has only six.
 */
const sideBySide = async ({ ctx, page, kind }, name, count, see) => {
  const tabs = (of) => Array.from({ length: count }, (_, i) => ({ tab: `${name}-${of}-${i + 1}`, label: `${of[0]}${i + 1}`, path: `reports/${name}-${of}-${i + 1}.html` }));
  const file = (lane) => `content/projects/atlas/${lane.path}`;
  const lanes = tabs(kind).map((lane) => ({ ...lane, file: file(lane), errors: [] }));
  // The two sizes of a test run at once: the first to come puts the tabs of both there, and the last to end takes them away.
  let test = standing.get(name);
  if (!test) {
    standing.set(name, test = { sizes: 0, tabs: ["phone", "desktop"].flatMap(tabs) });
    for (const lane of test.tabs) put(file(lane), report("A case"));
    standingTabs();
  }
  test.sizes++;
  try {
    for (const [i, lane] of lanes.entries()) {
      lane.page = i ? await (await ctx.browser().newContext({ ...VIEWPORTS[kind], colorScheme: "dark" })).newPage() : page;
      lane.page.setDefaultTimeout(15_000);
      lane.page.setDefaultNavigationTimeout(45_000);
      lane.page.on("pageerror", (e) => lane.errors.push(`pageerror: ${String(e.message).slice(0, 200)}`));
      lane.page.on("console", (m) => { if (m.type() === "error") lane.errors.push(`console: ${m.text().slice(0, 200)}`); });
    }
    const red = [], notRun = [];
    const each = async (cases) => {
      let next = 0;
      await Promise.all(lanes.map(async (lane) => {
        while (next < cases.length) {
          const [what, run] = cases[next++];
          lane.errors.length = 0;
          try {
            await run(lane);
          } catch (error) {
            red.push(await redCase(lane, `own.${name} ${kind}, ${what}`, error));
            await lane.page.setViewportSize(VIEWPORTS[kind].viewport).catch(() => {}); // it may have ended with its window taller
          }
        }
      }));
    };
    await see(each, notRun);
    if (red.length) throw new AggregateError(red, [`${red.length} red:`, ...red.map((error) => error.message), ...notRun.map((what) => `not run: ${what}`)].join("\n"));
  } finally {
    // A page that can't be closed must not take the place of what a case said.
    for (const lane of lanes.slice(1)) await lane.page?.context().close().catch(() => {});
    if (!--test.sizes) {
      standing.delete(name);
      standingTabs();
      for (const lane of test.tabs) fs.rmSync(path.join(ws, file(lane)));
    }
  }
};
/** A report with so much in it, and how tall it and its frame are once they rest. */
const tallness = ({ page, file, tab }) => {
  /** It rests, and is the same a second later. */
  const rests = async (name) => {
    let last;
    await eventually(async () => { const now = await heights(page), before = last; last = now; await page.waitForTimeout(250); assert.deepEqual(now, before, name); });
    await page.waitForTimeout(1000);
    assert.deepEqual(await heights(page), last, `${name}, a second later`);
    return last;
  };
  const shows = async (name, more) => {
    put(file, report("How tall it is", more));
    await visit(page, url(tab));
    await heading(page).waitFor();
    return rests(name);
  };
  const opens = async (name, open) => {
    await inside(page).locator("details").first().evaluate((e, now) => { e.open = now; }, open);
    return rests(`${name}, ${open ? "open" : "closed"}`);
  };
  return { rests, shows, opens };
};

flow("own.height", { server: "empty", parallel: true }, async ({ ctx, page, kind }) => {
  const window = page.viewportSize().height, lost = { lost: 0 };
  // As tall as what is in it. A pixel may be empty, and none may scroll.
  const fits = ({ view, body }) => view === body || view === body + 1;
  const table = `<dodd-table filter='Filter payouts'><table><thead><tr><th>Payout</th></tr></thead><tbody>${Array.from({ length: 80 }, (_, i) => `<tr><td>Payout ${i}</td></tr>`).join("")}</tbody></table></dodd-table>`;
  // The reader keeps the place when something above or below it closes or is filtered away.
  const stays = async (rests, name, what, act) => {
    await what.scrollIntoViewIfNeeded();
    const top = async () => Math.round((await what.boundingBox()).y), was = await top();
    await act();
    await rests(name);
    assert.ok(Math.abs(await top() - was) < 8, `${name}: it stood at ${was} and is at ${await top()}`);
  };
  await sideBySide({ ctx, page, kind }, "height", 6, (each) => each([
    ["short, and folded again and again", async (lane) => {
      const { shows, opens, rests } = tallness(lane);
      const short = await shows("short", fold);
      assert.ok(fits(short) && short.body < window * 0.7, JSON.stringify(short));
      assert.ok(Math.abs((await opens("short", true)).view - short.view - 1800) < 8);
      assert.ok(Math.abs((await opens("short", false)).view - short.view) <= 1);
      await shows("a fold, again and again", fold);
      for (let n = 0; n < 14; n++) await inside(lane.page).locator("details").evaluate((e, now) => { e.open = now; }, n % 2 === 0);
      assert.equal((await rests("folded fourteen times")).view, short.view);
    }],
    ...[".1s", ".2s", ".5s"].map((time) => [`moves ${time}`, async (lane) => {
      const { shows, rests } = tallness(lane), press = presser(lane.page, lost), box = inside(lane.page).locator("#c");
      const first = await shows(`moves ${time}`, `<style>#b{max-height:0;overflow:hidden;transition:max-height ${time} linear}#c:checked~#b{max-height:1800px}</style><input type='checkbox' id='c'><div id='b'>${text(1800)}</div>`);
      await press(box, () => box.isChecked(), `moves ${time}, opening`);
      const open = await rests(`moves ${time}, open`);
      assert.ok(fits(open) && open.view > 1800, JSON.stringify(open));
      await press(box, async () => !(await box.isChecked()), `moves ${time}, closing`);
      assert.ok(Math.abs((await rests(`moves ${time}, closed`)).view - first.view) <= 1);
    }]),
    ["long", async (lane) => {
      const long = await tallness(lane).shows("long", text(4000));
      assert.ok(fits(long) && long.body > 4000, JSON.stringify(long));
    }],
    ["as long as a long report on a phone", async (lane) => {
      const longest = await tallness(lane).shows("as long as a long report on a phone", text(47000));
      assert.ok(fits(longest) && longest.body > 47000, JSON.stringify(longest));
    }],
    ["placed against the window", async (lane) => assert.equal((await tallness(lane).shows("placed against the window", "<div style='position:absolute;top:0;height:1500px;width:9px'></div>")).view, 1500)],
    ["a rule that nothing uses", async (lane) => assert.ok(fits(await tallness(lane).shows("a rule that nothing uses", `<style>.modal{position:fixed;height:100vh}</style>${text(1600)}`)))],
    ["a filter in a long report", async (lane) => {
      const { shows, rests } = tallness(lane);
      await shows("a filter in a long report", text(2500) + table + text(600));
      const filter = inside(lane.page).getByRole("searchbox").or(inside(lane.page).getByPlaceholder("Filter payouts")).first();
      await stays(rests, "filtered", filter, () => filter.pressSequentially("Payout 7"));
    }],
    ["a fold in a long report", async (lane) => {
      const { shows, rests } = tallness(lane);
      await shows("a fold in a long report", text(2500) + fold + text(600));
      const summary = inside(lane.page).locator("summary");
      await stays(rests, "opened", summary, () => summary.press("Enter"));
      await stays(rests, "closed", summary, () => summary.press("Enter"));
    }],
  ]));
});

// A reader far down a long report stays there when the newer version takes its place. The line about it stays in sight.
flow("own.place", { server: "empty" }, async ({ page, go }) => {
  const long = (title) => report(title, `${text(3000)}<h2 id="later">Further down</h2>${text(3000)}`);
  // The titles are of one length: a longer one can put the status under it on a phone, and the report's own text then starts lower.
  put(REPORT, long("A long report 1"));
  await go(url("audit"));
  await heading(page).waitFor();
  const later = () => inside(page).locator("#later");
  await eventually(async () => assert.ok((await heights(page)).view > 6000));
  await later().evaluate((e) => e.scrollIntoView({ block: "center" }));
  const at = async () => Math.round((await later().boundingBox()).y);
  const was = await at();
  // For the words of a red run: what stood where each time the place was looked at. `tab` moves with the header above it, `report` with what is in the tab.
  const seen = [], from = Date.now();
  const kept = async (when) => {
    const within = await later().evaluate((e) => Math.round(e.getBoundingClientRect().top));
    const parts = await page.evaluate(() => {
      const card = document.querySelector(".dodd-project-document"), shown = card.querySelector(":scope > [data-mode]");
      let box = card.parentElement;
      while (box && !(box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
      const top = (e) => Math.round(e.getBoundingClientRect().top), tall = (e) => Math.round(e?.getBoundingClientRect().height ?? 0);
      return {
        scroll: Math.round((box ?? document.scrollingElement).scrollTop), tab: top(card.parentElement), report: top(shown), frame: top(shown.querySelector("iframe")),
        frameHeight: tall(shown.querySelector("iframe")), line: tall(card.querySelector("[data-part='newer']")), strip: tall(card.querySelector("[data-part='about']")),
      };
    });
    const place = await at();
    seen.push(`${when}, after ${Date.now() - from} ms: the place ${place}, inside the report ${within}, ${JSON.stringify(parts)}`);
    assert.ok(Math.abs(place - was) <= 8, `${when}: the place is at ${place} and was at ${was}\n${seen.join("\n")}`);
  };
  await kept("before");
  put(REPORT, long("A long report 2"));
  const press = page.getByRole("button", { name: "Show it" });
  await press.waitFor();
  const { y, height } = await press.boundingBox();
  assert.ok(y >= 0 && y + height <= page.viewportSize().height, `the line is in sight: its button is at ${y}`);
  await kept("the line came");
  await press.click();
  await eventually(async () => assert.equal(await heading(page).innerText(), "A long report 2"));
  await page.waitForTimeout(1500);
  await kept("the newer one is there");
  // Reload brings a newer one just the same. Its button is at the top, so it is pressed here without the page going there.
  put(REPORT, long("A long report 3"));
  await press.waitFor();
  await kept("another line came");
  await page.getByRole("button", { name: "Reload" }).evaluate((e) => e.click());
  await eventually(async () => assert.equal(await heading(page).innerText(), "A long report 3"));
  await page.waitForTimeout(1500);
  await kept("after Reload");
});

flow("own.window", { server: "empty", parallel: true }, async ({ ctx, page, kind, shot }) => {
  const window = page.viewportSize().height;
  // It uses its window, by a style: a window's height, so the bar over it stays in sight, and it follows the window. What is longer scrolls inside.
  const size = page.viewportSize();
  // The height that the first case to be done got, and which case that was: all others have to get the same.
  let given, from;
  await sideBySide({ ctx, page, kind }, "window", 6, async (each, notRun) => {
    await each([
      ["min-height: 100vh", "<div style='min-height:100vh'></div>"],
      ["100vh and more", "<div style='height:100vh'></div>" + text(1600)],
      ["60vh and more", "<div style='height:60vh'></div>" + text(1600)],
      ["one that moves after its window", `<style>main{min-height:100vh;transition:all .3s}</style>${text(1600)}`],
      ["a padding of the window's height", "<div style='padding-top:100vh'>x</div>"],
      ["a bar at the foot of the window", `<div style='position:fixed;bottom:0'>Total</div>${text(1600)}`],
      ["placed at the foot of the window", `<div style='position:absolute;bottom:0'>Total</div>${text(1600)}`],
      ["fixed", `<div style='position:fixed;inset:0;overflow:auto'>${text(2000)}</div>`],
      ["height: 100%", `<style>html,body,main,#desk{height:100%}body{padding:0}#desk{overflow:auto}</style><div id='desk'>${text(2000)}</div>`],
    ].map(([name, more]) => [name, async (lane) => {
      const { rests, shows } = tallness(lane);
      const { view } = await shows(name, more);
      assert.ok(view < window && view > window * 0.6, `${name}: ${view} of ${window}`);
      if (given === undefined) [given, from] = [view, name];
      assert.equal(view, given, `${name}, against what "${from}" got`);
      if (!["min-height: 100vh", "fixed", "height: 100%"].includes(name)) return;
      await lane.page.setViewportSize({ ...size, height: size.height + 200 });
      assert.equal((await rests(`${name}, a taller window`)).view, view + 200, name);
      await lane.page.setViewportSize(size);
      assert.equal((await rests(`${name}, the window as before`)).view, view, name);
    }]));
    // Its frame stays the same when something in it opens and closes.
    const opening = [
      ...[
        ["min-height on the body", `<style>body{min-height:100vh}</style>${fold}`],
        ["height: 100% on the body", `<style>html,body{height:100%}</style>${fold}`],
        ["min-height on a part", `<div style='min-height:100vh'>${fold}</div>`],
        ["min-height on a long part", `<div style='min-height:100vh'>${text(1600)}${fold}</div>`],
        ["something at its lower end", `<style>main{display:flex;flex-direction:column;min-height:100vh}footer{margin-top:auto}</style>${fold}<footer>End</footer>`],
      ].map(([name, more]) => [name, async (lane) => {
        const { shows, opens } = tallness(lane);
        for (const { view } of [await shows(name, more), await opens(name, true), await opens(name, false)]) assert.equal(view, given, `${name}, against what "${from}" got`);
      }]),
      ["a rule that matches later", async (lane) => {
        const { shows, opens } = tallness(lane);
        const before = await shows("a rule that matches later", `<style>details[open] div{min-height:100vh}</style>${fold}`);
        assert.ok(before.view < given, `${before.view} at first, against what "${from}" got`);
        assert.equal((await opens("a rule that matches later", true)).view, given, `open, against what "${from}" got`);
        assert.equal((await opens("a rule that matches later", false)).view, given, `it stays as it is, against what "${from}" got`);
      }],
    ];
    // They are held against the height that the first ones got. Where none got one, there is nothing to hold them against.
    if (given === undefined) notRun.push(...opening.map(([name]) => name));
    else await each(opening);
    // The one case of its list: it runs on the first page, which `shot` takes.
    await each([["as tall as its window", async (lane) => {
      await tallness(lane).shows("as tall as its window", "<div style='min-height:100vh'></div>");
      await shot("as-tall-as-its-window");
    }]]);
  });
});

// A use of the window that no plain rule tells, or a height that never rests, ends at the window's height too, and stays there.
flow("own.net", { server: "empty", parallel: true }, async ({ ctx, page, kind }) => {
  // Each takes the net's 2 seconds and 3 more, so all of them are open at once.
  await sideBySide({ ctx, page, kind }, "net", 9, async (each, notRun) => {
    let given;
    await each([["min-height: 100vh", async (lane) => {
      ({ view: given } = await tallness(lane).shows("min-height: 100vh", "<div style='min-height:100vh'></div>"));
    }]]);
    const cases = [
      ["a picture's attribute", "<svg width='9' height='100vh'></svg>"],
      ["a picture's attribute, and a long text", `<svg width='9' height='60vh'></svg>${text(1600)}`],
      ["a rule inside a rule", "<style>.hero{color:red;&.tall{min-height:100vh}}</style><div class='hero tall'>x</div>"],
      ["a part inside a rule", "<style>.page{color:red;> .hero{min-height:100vh}}</style><div class='page'><div class='hero'>x</div></div>"],
      ["a padding with a name in it", "<style>.pad{--h:9px;padding:calc(50vh - var(--h)) 0}</style><div class='pad'>x</div>"],
      ["100cqh", "<div style='min-height:100cqh'>x</div>"],
      ["a padding with a name in it, and a long text", `<style>.pad{--h:9px;padding:calc(50vh - var(--h)) 0}</style><div class='pad'>x</div>${text(1600)}`],
      ["a movement without end", "<style>@keyframes glide{to{padding-top:300px}}.glide{animation:glide 1.3s infinite alternate}</style><div class='glide'>x</div>"],
      ["taller than any frame", text(105000)],
    ].map(([name, more]) => [name, async ({ page, file, tab }) => {
      put(file, report("What the styles don't tell", more));
      await visit(page, url(tab));
      await heading(page).waitFor();
      await eventually(async () => assert.equal((await heights(page)).view, given, name));
      await page.waitForTimeout(3000);
      assert.equal((await heights(page)).view, given, `${name}, 3 seconds later`);
    }]);
    if (given === undefined) notRun.push(...cases.map(([name]) => name));
    else await each(cases);
  });
});

// A link in a report to another tab does what the tab strip does; one to another page adds an entry.
flow("own.link", desktop, async ({ page, go }) => {
  put(REPORT, report("With links", "<a href='/projects/ATLAS?tab=missions'>Its missions</a> <a href='/missions'>All missions</a>"));
  for (const [name, to, back] of [["Its missions", /tab=missions/, "**/review"], ["All missions", "**/missions", /tab=audit/]]) {
    await go(`${dashboard.base}/review`);
    await go(url("audit"));
    await inside(page).getByRole("link", { name }).click();
    await page.waitForURL(to);
    await page.goBack();
    await page.waitForURL(back);
  }
});

// Links as real reports have them: to a place further down, to Dodd by its full address, and to a file that lies beside the report.
flow("own.links-real", { server: "empty" }, async ({ page, phone, go, shot }) => {
  put(REPORT, report("With links", `<p><a href="#later">Later</a> <a href="http://localhost:38472/missions">Missions by address</a> <a href="notes/plan.md">The plan</a> <a href="http://example.com/old-statements">Old statements</a></p><div style="height:600px"></div><details><summary>Fold</summary><div style="height:4000px"></div><h2 id="later">Further down</h2></details><div style="height:300px"></div>`));
  const press = (name) => { const it = inside(page).getByRole("link", { name, exact: true }); return phone ? it.tap() : it.click(); };
  const place = inside(page).getByRole("heading", { name: "Further down" });
  await go(url("audit"));
  await heading(page).waitFor();
  // An address without https is not opened, but shown to be copied.
  await press("Old statements");
  await dialog(page).getByText("Dodd can't open this link").waitFor();
  assert.match(await dialog(page).innerText(), /Copy it to open it yourself:\s+http:\/\/example\.com\/old-statements/);
  await dialog(page).getByRole("button", { name: "Copy the address" }).waitFor();
  await settled(page);
  assert.equal(await focused(page), "Close");
  await shot("address");
  if (!phone) await expectAccessible(page);
  await page.keyboard.press("Escape");
  await dialog(page).waitFor({ state: "detached" });
  await press("The plan");
  await page.getByText("This link can't be opened from a report. To follow it, open the report's file in a browser.").waitFor();
  await shot("no-link");
  assert.match(page.url(), /tab=audit$/);
  await press("Later");
  await eventually(async () => { const at = (await place.boundingBox())?.y ?? -1; assert.ok(at >= 0 && at < page.viewportSize().height - 100, `the place is at ${at}`); });
  // The frame grew with the fold. A press within a few hundredths of a second of that can still go to the page (counted: none from 50 ms on).
  await eventually(async () => assert.ok((await heights(page)).view > 4000, "the frame has grown"));
  await page.waitForTimeout(200);
  // On a failure: whether the report got the press says whose fault it is.
  await inside(page).locator("html").evaluate((e) => e.addEventListener("click", () => { e.dataset.pressed = "yes"; }, true));
  await press("Missions by address");
  await page.waitForURL(`${dashboard.base}/missions`).catch(async (error) => {
    const side = await inside(page).locator("html").getAttribute("data-pressed", { timeout: 1000 }).then(
      (got) => (got ? "the report got the press and the dashboard did not follow it" : "the report did not get the press"),
      () => `the report is gone, the page is at ${page.url()}`,
    );
    throw new Error(`${side}: ${error.message}`, { cause: error });
  });
});

// The file changes and nothing tells the page: what stands in the frame and what the page says about it are of one version all the same.
flow("own.report-version", { server: "empty" }, async ({ page, phone, go }) => {
  const same = async (title) => {
    await eventually(async () => assert.equal(await heading(page).innerText(), title));
    await body(page).locator("[data-part='facts'] code").filter({ hasText: createHash("sha256").update(fs.readFileSync(path.join(ws, REPORT))).digest("hex") }).waitFor({ state: "attached" });
    assert.equal(await alert(page, "didn't start").count(), 0);
  };
  put(REPORT, report("Payments audit, December"));
  const looks = [];
  page.on("request", (r) => { if (r.url().includes("/api/health?scope=web")) looks.push(r.url()); });
  await go(url("audit"));
  await same("Payments audit, December");
  await page.waitForTimeout(500);
  assert.equal(looks.length, 0, "a report that comes as it was read is not read twice");

  // While the owner is on another tab, and on another page.
  await tab(page, "missions");
  put(REPORT, report("Payments audit, read again"));
  await tab(page, "audit");
  await same("Payments audit, read again");
  await leave(page, phone);
  put(REPORT, report("Payments audit, corrected", "<script>draw()</script>"));
  await page.goBack();
  await same("Payments audit, corrected");
  await alert(page, "This report has a script of its own").waitFor();

  // While its frame is on the way.
  let arrived, release;
  const asked = new Promise((r) => { arrived = r; }), held = new Promise((r) => { release = r; });
  await page.route("**/documents/audit*", async (route) => {
    arrived();
    await held;
    await route.continue();
  });
  await page.getByRole("button", { name: "Reload" }).click();
  await inTime("own.report-version: Reload was pressed and the browser asked for no new document", asked, 15_000);
  await eventually(async () => assert.equal(await page.getByRole("button", { name: "Reloading…" }).count(), 0));
  put(REPORT, report("Payments audit, final"));
  release();
  await same("Payments audit, final");
  assert.equal(await alert(page, "This report has a script of its own").count(), 0);
  await page.unroute("**/documents/audit*");

  // It changes and is then as it was, just while its frame is on the way: a new frame, and nobody waits for the refused one.
  let refused = 0;
  await page.route("**/documents/audit*", async (route) => {
    if (refused) return route.continue();
    put(REPORT, report("Something else"));
    const answer = await route.fetch();
    refused = answer.status();
    put(REPORT, report("Payments audit, final"));
    await route.fulfill({ response: answer });
  });
  await page.getByRole("button", { name: "Reload" }).click();
  await eventually(() => assert.equal(refused, 409));
  await same("Payments audit, final");

  // A notice that came up while the owner was on another page.
  await page.locator(phone ? '.dodd-phone-tabs a[href="/review"]' : '.dodd-rail a[data-page="review"]').click();
  await page.waitForURL("**/review");
  put("content/_kit/dodd-kit.css", "@import 'x.css';");
  try {
    await page.goBack();
    await alert(page, "The kit stylesheet tries to load a file and was not used.").waitFor();
    await same("Payments audit, final");
  } finally { fs.rmSync(path.join(ws, "content/_kit"), { recursive: true }); }
});

flow("own.report-fails", desktop, async ({ page, go, shot }) => {
  put(REPORT, report("Payments audit, December", "<script>draw()</script>"));
  let held = true;
  await page.route("**/documents/audit*", (route) => (held ? route.fulfill({ status: 500, body: "" }) : route.continue()));
  await go(url("audit"));
  await body(page).getByText("Loading Payments audit").waitFor({ state: "attached" });
  await alert(page, "The report didn't start within 5 seconds.").waitFor();
  assert.equal(await frame(page).evaluate((e) => getComputedStyle(e).opacity), "0");
  await shot("not-loaded");
  held = false;
  await alert(page, "The report didn't start").getByRole("button", { name: "Retry" }).press("Enter");
  await heading(page).waitFor();
  assert.equal(await alert(page, "The report didn't start").count(), 0);
  assert.equal(await atDocument(page), true, "the focus is at the report, and never in its frame by itself");
  await alert(page, "This report has a script of its own").waitFor();

  // One that is there and hasn't started: nobody can press or reach what isn't seen.
  let asked = 0;
  const silent = (route) => ++asked && route.fulfill({ contentType: "text/html", body: "<button style='position:fixed;inset:0;width:100%;height:100%' onclick='this.textContent=1' onfocus='this.textContent=1'>0</button>" });
  await page.route("**/documents/audit*", silent);
  await go(url("audit"));
  // The page takes a document that sends nothing for a refused one, reads itself again and gives it a second frame, once.
  await eventually(async () => assert.equal(asked, 2));
  const button = inside(page).locator("button");
  await button.waitFor({ state: "attached" });
  // With one of these the browser now and then keeps sending presses to the page after the frame is shown, too rarely for own.press to find it.
  const off = await frame(page).evaluate((e) => { const { visibility, pointerEvents } = getComputedStyle(e); return { visibility, pointerEvents, inert: e.closest("[inert]") !== null }; });
  assert.deepEqual(off, { visibility: "visible", pointerEvents: "auto", inert: false });
  const { x, y } = await frame(page).boundingBox();
  await page.mouse.click(x + 40, y + 40);
  await body(page).getByRole("button", { name: "Reload" }).focus();
  for (let n = 0; n < 4; n++) { await page.keyboard.press("Tab"); assert.notEqual(await page.evaluate(() => document.activeElement?.nodeName), "IFRAME"); }
  assert.equal(await button.textContent(), "0");
  assert.equal(asked, 2, "no press here brings a new frame");
  await page.unroute("**/documents/audit*", silent);

  await go(url("gone"));
  await alert(page, "This report file is missing: reports/bank-contracts.html").waitFor();
  put("content/projects/atlas/reports/bank-contracts.html", "<h1>Bank contracts</h1>");
  try {
    await body(page).getByRole("button", { name: "Retry" }).press("Enter");
    await heading(page).waitFor();
  } finally { fs.rmSync(path.join(ws, "content/projects/atlas/reports/bank-contracts.html")); }

  // The project opens with it, and it can't be shown.
  put(MANIFEST, manifestWith("gone"));
  try {
    await go(url());
    await alert(page, "This project opens with “Bank contracts”, which can't be shown now, so the overview is shown.").waitFor();
  } finally { put(MANIFEST, manifestWith()); }
});

flow("own.app", desktop, async ({ page, go, shot }) => {
  put(`${APP}/index.html`, app("Payout desk"));
  await go(url("app"));
  const paused = alert(page, "This app waits for your approval. Nothing is approved on this computer yet");
  await paused.waitFor();
  assert.equal(await paused.getByRole("link", { name: "Review" }).getAttribute("href"), "/review?kind=activation");
  approveApp(ws);
  elsewhere();
  await eventually(async () => assert.equal(await heading(page).innerText(), "Payout desk"));
  assert.equal(await body(page).getByRole("link", { name: "App access" }).getAttribute("href"), "/projects/ATLAS?tab=settings#pj-access");
  const may = body(page).locator(".dodd-disclosure").filter({ hasText: "What it may do" });
  await may.getByText("0 of 3 granted").waitFor();
  await may.locator("summary").press("Enter");
  assert.match((await may.innerText()).replace(/\s+/g, " "), /Read project tasks See the open and finished tasks of this project\. Not granted/);
  await expectAccessible(page);
  await shot("app");

  // Another version waits: the approved one goes on. Once it is approved the open page takes it, and blames nobody.
  put(`${APP}/index.html`, app("Payout desk 2"));
  elsewhere();
  const newer = alert(page, "Another version of this app waits for approval.");
  await newer.waitFor();
  assert.equal(await newer.getByRole("link", { name: "Review" }).getAttribute("href"), "/review?item=activation%3Aview%3AATLAS%2Fapp");
  assert.equal(await heading(page).innerText(), "Payout desk");
  approveApp(ws);
  elsewhere();
  await eventually(async () => assert.equal(await heading(page).innerText(), "Payout desk 2"));
  await newer.waitFor({ state: "detached" });
  // Only what the document doesn't show changes: that is another approval too, with a frame of its own.
  await inside(page).locator("html").evaluate((e) => { e.dataset.kept = "yes"; });
  put(`${APP}/view.yaml`, `${VIEW}# reviewed again\n`);
  approveApp(ws);
  elsewhere();
  await eventually(async () => assert.equal(await inside(page).locator("html").getAttribute("data-kept"), null));
  await heading(page).waitFor();
  assert.equal(await body(page).locator("[data-fallback]").count(), 0);

  // Approved on another device while the owner is on another page.
  await leave(page, false);
  put(`${APP}/index.html`, app("Payout desk 3"));
  approveApp(ws);
  await page.goBack();
  await eventually(async () => assert.equal(await heading(page).innerText(), "Payout desk 3"));
  assert.equal(await body(page).locator("[data-fallback]").count(), 0);

  // What it may not do is said in the words of App access.
  await inside(page).getByRole("button", { name: "Read a task" }).click();
  const refused = alert(page, "The app has no access to “Read project tasks”.");
  await refused.waitFor();
  assert.equal(await refused.getByRole("link", { name: "App access" }).getAttribute("href"), "/projects/ATLAS?tab=settings#pj-access");
  await inside(page).getByText("Answer: out-of-scope").waitFor();
  // It is said until the owner grants just that, in another tab of the browser.
  const settings = await page.context().newPage();
  for (const [title, left] of [["Send requests", 1], ["Read project tasks", 0]]) {
    await settings.goto(`${url("settings")}#pj-access`);
    await settle(settings);
    const row = settings.locator("#pj-access").getByRole("listitem").filter({ hasText: title });
    await row.getByRole("button", { name: `Grant selected capabilities: ${title}` }).press("Enter");
    await row.getByRole("button", { name: "Grant selected capabilities", exact: true }).press("Enter");
    await row.getByText("Granted", { exact: true }).waitFor();
    elsewhere();
    await may.getByText(`${2 - left} of 3 granted`).waitFor();
    assert.equal(await refused.count(), left, title);
  }
  // Asked while the grants can't be read: refused, and no longer said once they are back.
  const file = path.join(ws, ".dodd/project-grants.json"), whole = fs.readFileSync(file);
  await page.bringToFront();
  fs.writeFileSync(file, "{");
  try {
    elsewhere();
    await may.getByText("Can't be read", { exact: true }).waitFor();
    await inside(page).getByRole("button", { name: "Read a task" }).click();
    await refused.waitFor();
  } finally { fs.writeFileSync(file, whole); }
  elsewhere();
  await may.getByText("2 of 3 granted").waitFor();
  await refused.waitFor({ state: "detached" });
  // Taken back there, and this page hasn't heard of it: the refusal has it read again, and it is said until it is granted anew.
  const row = settings.locator("#pj-access").getByRole("listitem").filter({ hasText: "Read project tasks" });
  await row.getByRole("button", { name: "Revoke access: Read project tasks" }).press("Enter");
  await row.getByRole("button", { name: "Revoke access", exact: true }).press("Enter");
  await row.getByText("Not granted", { exact: true }).waitFor();
  await settings.close();
  await inside(page).getByRole("button", { name: "Read a task" }).click();
  await refused.waitFor();
  await may.getByText("1 of 3 granted").waitFor();
  assert.equal(await refused.count(), 1);
  // What was granted can't be read.
  const good = fs.readFileSync(file);
  fs.writeFileSync(file, "{");
  try {
    elsewhere();
    await may.getByText("Can't be read", { exact: true }).waitFor();
    await may.getByText("What was granted can't be read. Until that is repaired the app may do nothing.").waitFor({ state: "attached" });
    assert.equal(await refused.count(), 1, "it is still said, in the same words");
    await shot("app-unread");
  } finally { fs.writeFileSync(file, good); }

  // It leaves its page: closed, and Retry really starts it again.
  await inside(page).getByRole("button", { name: "Open the bank's page" }).click();
  const closed = alert(page, "The app tried to open another page in its frame, so it was closed.");
  await closed.waitFor();
  assert.equal(await frame(page).count(), 0);
  await shot("closed");
  await closed.getByRole("button", { name: "Retry" }).press("Enter");
  await eventually(async () => assert.equal(await heading(page).innerText(), "Payout desk 3"));
});

// The app's own buttons: the kit's look, unless the app has one of its own. An app may style them only in part: a size without a
// padding, a dark text without a ground, a ground without a text.
flow("own.buttons", { server: "empty" }, async ({ page, phone, go }) => {
  put(`${APP}/index.html`, `${app(`Payout desk, buttons, ${phone ? "phone" : "desktop"}`)}<style>input { width: 16px; height: 20px; background: rgb(1, 2, 3); } #light { background: #fff; color: #222; } #light button { color: inherit; }</style>
    <p><input id="own" type="button" value="x"> <button id="off" disabled>Not now</button> <button id="red" style="color: #ef4444">Delete</button> <button id="red-off" style="color: #ef4444" disabled>Delete</button></p><p id="light"><button id="dark-text">Pay</button> <button id="dark-text-off" disabled>Not now</button></p><p style="background: #fff; color-scheme: light"><button id="says-light">Pay</button> <button id="says-light-off" disabled>Not now</button></p>`);
  approveApp(ws);
  await go(url("app"));
  // The colours as they are painted: a computed colour may be written as lab().
  const look = (id) => shownIn(page).locator(id).evaluate((b) => {
    const s = getComputedStyle(b), r = b.getBoundingClientRect(), pen = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d");
    const light = (color) => { pen.fillStyle = color; pen.fillRect(0, 0, 1, 1); const [red, green, blue] = pen.getImageData(0, 0, 1, 1).data; return Math.round((red + green + blue) / 3); };
    return { width: Math.round(r.width), height: Math.round(r.height), ground: light(s.backgroundColor), text: light(s.color), corner: s.borderTopLeftRadius, cursor: s.cursor };
  });
  const near = (got, want, what) => assert.ok(Math.abs(got - want) <= 3, `${what}: ${got}, not about ${want}`);
  const height = phone ? 44 : 32, read = await look("#read"), off = await look("#off"), own = await look("#own");
  assert.deepEqual([read.height, read.corner, read.cursor], [height, "5px", "pointer"]);
  near(read.ground, 33, "the ground of --surface-2"); near(read.text, 233, "the text of --fg");
  assert.deepEqual([off.height, off.corner, off.cursor], [height, "5px", "not-allowed"]);
  near(off.ground, 24, "disabled, the ground of --surface-1"); near(off.text, 142, "disabled, the text of --fg-3");
  assert.deepEqual([own.width, own.height, own.ground, own.text], [16, phone ? 23 : 20, 2, read.text], "a size and a ground of its own stay, with a light text");
  for (const id of ["#red", "#red-off"]) assert.ok((await look(id)).ground < 40, `${id}: a bright colour stands on a dark ground, also when disabled`);
  for (const id of ["#dark-text", "#dark-text-off", "#says-light", "#says-light-off"]) {
    const it = await look(id);
    assert.ok(it.text < 140 && it.ground > 220, `${id}: a dark text stands on a light ground, not ${JSON.stringify(it)}`);
  }
});

// Pressed once: only a press that the page got instead is made again, and only one of those in a test (see `presser`).
flow("own.press", { server: "empty" }, async ({ page, phone, go }) => {
  put(REPORT, report("Payments audit, December", "<input type='checkbox' id='c'>"));
  put(`${APP}/index.html`, app(`Payout desk, ${phone ? "phone" : "desktop"}`)); // the same one can't be approved twice
  approveApp(ws);
  const press = presser(page), box = inside(page).locator("#c"), read = inside(page).getByRole("button", { name: "Read a task" });
  for (let n = 0; n < 5; n++) {
    await go(url("audit"));
    await press(box, () => box.isChecked(), `report, opening ${n + 1}`);
    await go(url("app"));
    await press(read, async () => (await inside(page).locator("#said").textContent()) !== "Nothing asked yet", `app, opening ${n + 1}`);
  }
});

// A frame can't be made dead on purpose. What the page gets from one, and never from one that works, is sent to it here.
flow("own.dead-frame", { server: "empty" }, async ({ page, go, shot }) => {
  put(REPORT, report("Payments audit, December", "<input type='checkbox' id='c'>"));
  const signs = (type, count, buttons = 0) => frame(page).evaluate((e, [type, count, buttons]) => {
    const box = e.getBoundingClientRect();
    for (let n = 0; n < count; n++) e.dispatchEvent(new PointerEvent(type, { bubbles: true, isPrimary: true, buttons, clientX: box.left + 20 + n, clientY: box.top + 20 }));
    return e.style.maxWidth !== "";
  }, [type, count, buttons]);
  const mark = () => inside(page).locator("html").evaluate((e) => { e.dataset.kept = "yes"; });
  const kept = () => inside(page).locator("html").getAttribute("data-kept");
  /** Longer than a frame is woken and rests. */
  const rest = async () => { await page.waitForTimeout(400); assert.equal(await frame(page).evaluate((e) => e.style.maxWidth), "", "it is as wide as before"); };
  const shown = async () => { await page.locator(".dodd-project-document > [data-ready]").waitFor(); await heading(page).waitFor(); await mark(); };
  const open = async () => { await go(url("audit")); await shown(); };

  await open();
  assert.equal(await signs("pointermove", 2), false, "the pointer may come in");
  await signs("pointerout", 1);
  assert.equal(await signs("pointermove", 9, 1), false, "a drag that began in the page");
  assert.equal(await signs("pointermove", 3), true, "woken");
  await rest();
  assert.equal(await signs("pointerdown", 1, 1), true, "woken again");
  assert.equal(await frame(page).evaluate((e) => e.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }))), false, "such a press gives the frame no focus");
  await rest();
  assert.equal(await kept(), "yes");
  await signs("pointerdown", 1, 1);
  await eventually(async () => assert.equal(await kept(), null, "loaded anew"));
  await shown();
  for (let n = 0; n < 5; n++) { await signs("pointerdown", 1, 1); await rest(); }
  assert.equal(await kept(), "yes", "once, and never again");
  const said = alert(page, "The report doesn't get your presses. Reload the page to use it.");
  assert.equal(await said.count(), 1);
  await expectAccessible(page);
  await shot("dead");
  await said.getByRole("button", { name: "Reload the page" }).press("Enter");
  await eventually(async () => assert.equal(await said.count(), 0));

  // What the owner typed or pressed in it stays.
  await open();
  await inside(page).locator("#c").click();
  await eventually(async () => assert.equal(await page.evaluate(() => document.activeElement?.nodeName), "IFRAME"));
  await page.waitForTimeout(100);
  for (let n = 0; n < 4; n++) { await signs("pointerdown", 1, 1); await rest(); }
  await said.waitFor();
  assert.equal(await kept(), "yes");
  assert.equal(await inside(page).locator("#c").isChecked(), true);
  // It works after all: the line goes.
  await said.getByRole("button").focus();
  await inside(page).locator("#c").click();
  await eventually(async () => assert.equal(await said.count(), 0));
});

/**
 * A page on a screen of another scale. It is the browser's own scale: under Playwright's deviceScaleFactor no press ever reaches a sandboxed frame
 * that has round corners or lies under a fixed bar, also in a page of two lines, and with the browser's own scale all of them do.
 */
async function onScreen({ scale, width, height, touch = false }, see) {
  const browser = await launchBrowser(playwright, process.env.E2E_BROWSER, { args: [`--force-device-scale-factor=${scale}`, `--window-size=${width},${height}`] });
  try {
    const page = await (await browser.newContext({ viewport: null, hasTouch: touch, colorScheme: "dark" })).newPage();
    page.setDefaultTimeout(15_000);
    await see(page);
    assert.equal(await page.evaluate(() => devicePixelRatio), scale);
  } finally { await browser.close(); }
}

flow("own.scale", desktop, async () => {
  put(REPORT, report("Payments audit, December", "<input type='checkbox' id='c'>"));
  put(`${APP}/index.html`, app("Payout desk, scaled"));
  approveApp(ws);
  for (const screen of [{ scale: 1.25, width: 1280, height: 900 }, { scale: 2.625, width: 390, height: 844, touch: true }]) await onScreen(screen, async (page) => {
    const press = (it) => (screen.touch ? it.tap() : it.click());
    await page.goto(url("audit"));
    await press(shownIn(page).locator("#c"));
    await eventually(async () => assert.equal(await shownIn(page).locator("#c").isChecked(), true, `report, scale ${screen.scale}`));
    await page.goto(url("app"));
    await press(shownIn(page).getByRole("button", { name: "Read a task" }));
    await eventually(async () => assert.notEqual(await shownIn(page).locator("#said").textContent(), "Nothing asked yet", `app, scale ${screen.scale}`));
  });
});

flow("own.dead-frame-edge", desktop, async () => {
  put(REPORT, report("Payments audit, December", "<input type='checkbox' id='c'>"));
  await onScreen({ scale: 1.25, width: 1280, height: 900 }, async (wide) => {
    await wide.goto(url("audit"));
    await wide.locator(".dodd-project-document > [data-ready]").waitFor();
    await eventually(async () => assert.equal(await frame(wide).count(), 1, "the one that came with the page's own HTML is gone"));
    await wide.addStyleTag({ content: ".dodd-project-document { margin: 0.4px 0 0 0.3px !important; } .dodd-project-document iframe { height: 200.3px !important; }" });
    await frame(wide).scrollIntoViewIfNeeded();
    await wide.waitForTimeout(500);
    await frame(wide).evaluate((e) => {
      window.woken = 0;
      new MutationObserver(() => { if (e.style.maxWidth) window.woken++; }).observe(e, { attributes: true, attributeFilter: ["style"] });
    });
    const { x, y, width, height } = await frame(wide).boundingBox();
    for (const off of [-1, -0.6, -0.2, 0.2, 0.6, 1]) {
      for (const at of [y + off, y + height - off]) { await wide.mouse.move(x + 40, at); await wide.mouse.move(x + 240, at, { steps: 12 }); }
      for (const at of [x + off, x + width - off]) { await wide.mouse.move(at, y + 40); await wide.mouse.move(at, y + 160, { steps: 12 }); }
    }
    await wide.waitForTimeout(300);
    assert.equal(await wide.evaluate(() => window.woken), 0, "a frame that works is left alone");
  });
});

flow("own.questions", { server: "empty" }, async ({ page, phone, go, shot }) => {
  put(REPORT, report("Payments audit, December", "<p><a href='https://example.com/two'>Another link</a></p>"));
  await go(url("audit"));
  await inside(page).getByRole("link", { name: "The statements online" }).click();
  await dialog(page).getByText("Open a link outside Dodd?").waitFor();
  // The browser reports the press in the frame only now.
  await settled(page);
  assert.equal(await focused(page), "Cancel", "an Enter that was meant for the page opens nothing");
  const [cancel, open] = await Promise.all(["Cancel", "Open link"].map((name) => dialog(page).getByRole("button", { name }).boundingBox()));
  assert.ok(cancel.y === open.y && cancel.x < open.x, "the buttons stand side by side");
  // On a phone axe takes the tab bar behind the open dialog for something that covers its buttons (target-size, partiallyObscured).
  if (phone) await expectTargets(page, { scope: ".dodd-project-question" });
  else await expectAccessible(page);
  await page.keyboard.press("Escape");
  await dialog(page).waitFor({ state: "detached" });
  await eventually(async () => assert.equal(await atDocument(page), true, "the keyboard goes on at the report"));

  // Two at once: one after the other.
  await page.evaluate(() => { window.open = (href) => { (window.opened ??= []).push(href); return null; }; });
  await inside(page).locator("html").evaluate((e) => { for (const a of e.querySelectorAll("a")) a.click(); });
  await dialog(page).getByText("https://example.com/statements").waitFor();
  await settled(page);
  await dialog(page).getByRole("button", { name: "Open link" }).click();
  await dialog(page).getByText("https://example.com/two").waitFor();
  assert.equal(await dialog(page).count(), 1);
  assert.equal(await focused(page), "Cancel");
  await settled(page);
  await dialog(page).getByRole("button", { name: "Cancel" }).click();
  await dialog(page).waitFor({ state: "detached" });
  assert.deepEqual(await page.evaluate(() => window.opened), ["https://example.com/statements"]);
  if (!fs.existsSync(path.join(ws, ".dodd", "activation"))) approveApp(ws);

  // A newer version of a report takes nothing away by itself: the question stays, and the newer one waits for a press.
  await inside(page).getByRole("link", { name: "Another link" }).click();
  await dialog(page).waitFor();
  put(REPORT, report("Payments audit, corrected"));
  elsewhere();
  await page.getByText("This report has a newer version.").waitFor();
  assert.equal(await dialog(page).count(), 1, "the question is still there");
  await settled(page);
  await dialog(page).getByRole("button", { name: "Cancel" }).click();
  await dialog(page).waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Show it" }).click();
  await eventually(async () => assert.equal(await heading(page).innerText(), "Payments audit, corrected"));

  // A request that leaves this PC goes only after Send, and an answer always comes back.
  const sent = [];
  await page.route("**/app/actions", (route) => {
    sent.push(route.request().postDataJSON());
    return route.fulfill({ json: sent.at(-1).confirm ? { ok: true, result: {} } : QUESTION });
  });
  await go(url("app"));
  // An app has the window's height, whatever it draws and whenever. What is longer scrolls inside.
  const drawn = (html) => inside(page).locator("main").evaluate((e, now) => { const more = e.querySelector("#more") ?? e.appendChild(Object.assign(document.createElement("div"), { id: "more" })); more.innerHTML = now; }, html);
  const start = (await heights(page)).view;
  assert.ok(start > 320 && start < page.viewportSize().height, `an app of a few words is ${start} high`);
  for (const [html, high] of [["<div style='height:3000px'></div>", (view) => view === start], ["", (view) => view === start], ["<div style='height:100vh'></div>", (view) => view === start], ["<div style='position:fixed;inset:0'></div>", (view) => view === start]]) {
    await drawn(html);
    await eventually(async () => { const { view } = await heights(page); assert.ok(high(view), `${view} for ${html}, ${start} at first`); });
    await page.waitForTimeout(300);
    const { view } = await heights(page);
    assert.ok(high(view), `it stays: ${view} for ${html}`);
  }
  await drawn("");
  // Its script presses the button, and nobody else did.
  await inside(page).getByRole("button", { name: "Replay failed payouts" }).evaluate((e) => e.click());
  await inside(page).getByText("Answer: needs-input").waitFor();
  assert.equal(sent.length, 0);
  // A press that is reported only after the request: the rule stays, and the page says what to do.
  await heading(page).evaluate((e) => e.addEventListener("pointermove", () => document.getElementById("send").click(), { once: true }));
  await heading(page).click();
  await page.getByText("The app's request came before Dodd saw your press, so nothing was sent. Press again.").waitFor();
  assert.equal(sent.length, 0);
  await inside(page).getByRole("button", { name: "Replay failed payouts" }).click();
  await dialog(page).getByText("Send this request?").waitFor();
  const said = (await dialog(page).innerText()).replace(/\s+/g, " ");
  for (const words of [QUESTION.prompt.effect, QUESTION.prompt.destination, "Writes outside the workspace", "This leaves this computer"]) assert.ok(said.includes(words), said);
  assert.equal(await focused(page), "Cancel");
  await shot("question");
  await settled(page);
  await page.keyboard.press("Enter");
  await inside(page).getByText("Answer: declined").waitFor();
  assert.equal(sent.length, 1);
  await inside(page).getByRole("button", { name: "Replay failed payouts" }).click();
  await dialog(page).waitFor();
  await settled(page);
  await dialog(page).getByRole("button", { name: "Send" }).click();
  await inside(page).getByText("Answer: done").waitFor();
  assert.deepEqual(sent.map((s) => s.confirm ?? null), [null, null, QUESTION.digest]);

  // The first press of all in a page just opened, right on the button that sends. It was a double click: the second one hits what is beside the
  // question or its cross in the moment it opens, and counts for nothing.
  await go(`${dashboard.base}/review`);
  await go(url("app"));
  await heading(page).waitFor();
  await page.evaluate(() => new MutationObserver((_, seen) => {
    const spots = document.querySelectorAll("dialog [data-part='scrim'], dialog [data-part='actions'] button");
    if (!spots.length) return;
    seen.disconnect();
    window.hit = spots.length;
    for (const spot of spots) spot.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
  }).observe(document.body, { childList: true, subtree: true }));
  await inside(page).getByRole("button", { name: "Replay failed payouts" }).click({ delay: 100 });
  await dialog(page).waitFor();
  assert.equal(await page.evaluate(() => window.hit), 2);
  await settled(page);
  assert.equal(await dialog(page).count(), 1, "it still asks");
  // Back leaves the page and its question, and nothing goes out.
  await page.goBack();
  await page.waitForURL("**/review");
  await dialog(page).waitFor({ state: "detached" });
  assert.deepEqual(sent.map((s) => s.confirm ?? null), [null, null, QUESTION.digest, null]);

  // An app that changes takes its open question with it at once: only a report waits for a press.
  await go(url("app"));
  await heading(page).waitFor();
  await inside(page).getByRole("button", { name: "Replay failed payouts" }).click({ delay: 100 });
  await dialog(page).waitFor();
  put(`${APP}/index.html`, app(`Payout desk, anew on the ${phone ? "phone" : "desktop"}`));
  approveApp(ws);
  elsewhere();
  await page.getByText("Payout desk has changed, so its question is gone. What it asked for was not done.").waitFor();
  assert.equal(await dialog(page).count(), 0);
  assert.equal(await page.getByRole("button", { name: "Show it" }).count(), 0, "no press is waited for");
});

// The dashboard opens a link of a document, not the browser: no press asks the browser for another tab, a window or a file. All but the first stand
// where the kit can't see them, two of them around a box to tick (one only looks like one, the other becomes a field while it is pressed), and the app keeps every press from its other listeners.
flow("own.links-presses", desktop, async ({ page, go }) => {
  const links = `<p><a id="seen" href="/review/updates">Seen</a> <a id="mission" href="/missions">All missions</a></p><div id="unseen"><template shadowrootmode="closed"><a style="display:block" href="/review/updates">Unseen</a></template></div><div id="box"><input type="checkbox" style="display:block;width:180px;height:25px;margin:0"><template shadowrootmode="closed"><a style="display:block" href="/review/updates"><slot></slot></a></template></div><div id="sum"><math style="display:block"><input type="checkbox" style="display:block;width:180px;height:25px"></input></math><template shadowrootmode="closed"><a style="display:block" href="/review/updates"><slot></slot></a></template></div><p id="framed"><iframe style="height:60px" srcdoc="<a style='display:block;height:40px' href='/review/updates'>In a frame</a>"></iframe></p>`;
  put(REPORT, report("With links", links));
  put(`${APP}/index.html`, app("Payout desk") + links);
  put(`${APP}/app.js`, `for (const type of ["click", "auxclick"]) window.addEventListener(type, function (event) { if (event.target.type === "checkbox") event.target.type = "text"; event.stopImmediatePropagation(); }, true);`);
  approveApp(ws);
  const tabs = [];
  page.context().on("page", (it) => tabs.push(it.url()));
  page.on("download", (it) => tabs.push(it.url()));
  for (const tab of ["audit", "app"]) {
    await go(url(tab));
    await shownIn(page).locator("h1").first().waitFor();
    for (const how of [{ button: "middle" }, { modifiers: ["Control"] }, { modifiers: ["Shift"] }, { modifiers: ["Alt"] }]) {
      for (const id of ["seen", "unseen", "box", "sum", "framed"]) {
        await inside(page).locator(`#${id}`).click({ ...how, position: { x: 20, y: 12 }, force: true }); // the frame takes no press
        await page.waitForTimeout(400);
        assert.deepEqual([tabs, page.url(), await page.locator(".dodd-project-document [data-fallback]").count()], [[], url(tab), 0], `${tab}, ${id}, ${JSON.stringify(how)}`);
      }
    }
    await inside(page).frameLocator("#framed iframe").getByText("In a frame").waitFor();
    assert.equal(await inside(page).locator("#framed iframe").evaluate((e) => { e.focus(); return document.activeElement === e; }), false, "it is shown, and the keyboard doesn't get there");
  }
  // The same press on a link of the dashboard itself does open one, so the test would see it.
  await page.locator('.dodd-rail a[data-page="review"]').click({ button: "middle" });
  await eventually(() => assert.equal(tabs.length, 1));
  await go(url("audit"));
  await inside(page).locator("#mission").click();
  await page.waitForURL("**/missions");
});

// The page reads by itself after a change. A press on Reload in that time is a press: the reader gets the new frame.
flow("own.reload-while-reading", desktop, async ({ page, go }) => {
  put(REPORT, report("Payments audit, December"));
  await go(url("audit"));
  await eventually(async () => assert.equal(await heading(page).innerText(), "Payments audit, December"));
  let arrived, release;
  const asked = new Promise((r) => { arrived = r; }), held = new Promise((r) => { release = r; });
  await page.route("**/projects/ATLAS**", async (route) => {
    if (route.request().headers().rsc) {
      arrived();
      await held;
    }
    await route.fallback();
  });
  put(REPORT, report("Payments audit, read by itself"));
  await asked;
  await page.waitForTimeout(500); // the reading is on its way
  assert.equal(await page.getByRole("button", { name: "Reloading…" }).count(), 0, "a reading of the page's own makes nothing busy");
  await page.locator(".dodd-project-document button", { hasText: "Reload" }).evaluate((e) => e.click());
  await page.getByRole("button", { name: "Reloading…" }).waitFor();
  release();
  await eventually(async () => assert.equal(await heading(page).innerText(), "Payments audit, read by itself"));
});

// Each press first asks who answers. Where that takes long and the page's own reading ends meanwhile, the button is busy for the press's reading.
flow("own.reload-slow-answer", desktop, async ({ page, go }) => {
  put(REPORT, report("Payments audit, December"));
  await go(url("audit"));
  await eventually(async () => assert.equal(await heading(page).innerText(), "Payments audit, December"));
  const readings = [];
  await page.route("**/projects/ATLAS**", async (route) => {
    if (route.request().headers().rsc) await new Promise((read) => readings.push(read));
    await route.fallback();
  });
  put(REPORT, report("Payments audit, read by itself"));
  await eventually(() => assert.equal(readings.length, 1));
  await page.route("**/api/health?scope=web*", async (route) => {
    await page.waitForTimeout(1500);
    await route.fallback();
  });
  await page.locator(".dodd-project-document button", { hasText: "Reload" }).evaluate((e) => e.click());
  readings[0](); // the page's own reading ends before the answer is there
  await eventually(() => assert.equal(readings.length, 2));
  await page.getByRole("button", { name: "Reloading…" }).waitFor();
  readings[1]();
  await eventually(async () => assert.equal(await heading(page).innerText(), "Payments audit, read by itself"));
});
