// Case 11, library: the pages of the Library render without clipping, an item opens beside the list with a URL,
// and Back closes it. (A missing item is case 1, B13; the list itself is 37-library-list.) What the Library
// changes itself, or is asked to refresh, shows in the open document without a reload, also when somebody types while the page is read
// again; the list counts days in the workspace's zone.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { settled } from "../lib/record.mjs";
import { flow } from "../lib/spec.mjs";
import { eventually, settle } from "../lib/page.mjs";

const VIEWS = ["today", "all", "vault", "projects", "missions-all"];
const ITEM = "vault/learnings/export-checksums/README.md";

flow("library", { parallel: true }, async ({ page, go, phone }) => {
  for (const view of VIEWS) {
    const res = await go(`/library?view=${view}`);
    assert.ok(res.status() < 400, `/library?view=${view} answers ${res.status()}`);
    await page.locator("h1").first().waitFor({ state: "visible" });
    await expectNotClipped(page, { scope: "main" });
  }
  for (const url of ["/library/proposals", "/library/health"]) {
    assert.ok((await go(url)).status() < 400, `${url} answers`);
    await expectNotClipped(page, { scope: "main" });
  }

  // The Knowledge pages' links and copy buttons are 44px targets on a phone (B19 for Knowledge).
  if (phone) {
    for (const url of ["/library", "/library/lessons", "/library/proposals", "/library/health"]) {
      await go(url);
      await page.locator("h1").first().waitFor({ state: "visible" });
      await expectTargets(page, { scope: "main", allow: ".dodd-row" });
    }
  }

  // The old Knowledge tab leads to Health, which has a spec of its own (36).
  // The redirect arrives as a second document: wait for it instead of settling the first one.
  await page.goto("/library/knowledge", { waitUntil: "commit" });
  await page.waitForURL((u) => u.pathname === "/library/health", { timeout: 20_000 });
  await settle(page);
  assert.equal(new URL(page.url()).pathname, "/library/health", "/library/knowledge lands on Health");

  // An item opens beside the list with a URL; Back closes it and stays on the page.
  await go("/library?type=learning");
  await page.locator(".dodd-page .dodd-row a", { hasText: "Export checksums are computed twice" }).first().click();
  await page.waitForURL(/item=/);
  await page.locator(".dodd-panel").waitFor({ state: "visible" });
  assert.ok(decodeURIComponent(page.url()).includes(ITEM), "the URL names the item");
  await page.goBack();
  await page.waitForURL((u) => !u.search.includes("item="));
  assert.equal(new URL(page.url()).pathname, "/library", "Back stays in the Library");
});

// Next drops a refresh on its way when the address changes, as it does with every letter in the search.
flow("library.refresh-dropped", { kinds: ["desktop"] }, async ({ page, go }) => {
  await page.addInitScript(() => { globalThis.EventSource = class { close() {} }; }); // only "r" reads here
  await go("/library");
  await settled(page);
  const reads = [];
  let hold = null;
  await page.route((url) => url.pathname === "/library" && url.searchParams.has("_rsc"), async (route) => {
    if (route.request().headers()["next-router-prefetch"]) return route.continue();
    reads.push(new URL(route.request().url()).searchParams.get("q"));
    await hold;
    await route.continue().catch(() => {}); // the dropped one
  });
  const later = () => page.waitForTimeout(1000);

  await page.keyboard.press("r");
  await eventually(() => assert.equal(reads.length, 1));
  await later();
  assert.deepEqual(reads, [null], "one press reads the page once");

  let answer;
  hold = new Promise((done) => { answer = done; });
  await page.keyboard.press("r");
  await eventually(() => assert.equal(reads.length, 2, "the answer to this one is held back"));
  const search = page.getByRole("searchbox", { name: "Search the library" });
  await search.fill("export");
  await page.waitForURL(/[?&]q=export/);
  answer();
  await eventually(() => assert.equal(reads.length, 3, "the page is read again"));
  await later();
  assert.deepEqual([reads, await search.inputValue()], [[null, null, "export"], "export"], "once, at the new address, and what was typed stays");
});

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

// The write workspace behind `base`: a full run serves a second one, beside the first.
const workspaceOf = (base) => {
  const first = process.env.E2E_RW_WS;
  if (base !== process.env.E2E_RW_ALT) return first;
  return path.join(path.dirname(path.dirname(first)), "rw2", path.basename(first));
};

const LONG_BODY = Array.from({ length: 60 }, (_, i) => `Paragraph ${i + 1}. A line of text that makes the document long enough to scroll.`).join("\n\n");

flow("library.own-change", { server: "rw" }, async ({ page, kind, phone, base, go }) => {
  const content = path.join(workspaceOf(base), "content");
  const slug = `2099-01-02-own-change-${kind}`;
  const missionId = `missions/${slug}/README.md`;
  const reportId = `ops-runs/own-change/2099-01/2099-01-01-${kind}.md`;
  const mission = path.join(content, missionId);
  const report = path.join(content, reportId);
  const put = (file, text) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };
  const edit = (change) => fs.writeFileSync(mission, change(fs.readFileSync(mission, "utf8")));
  const at = (id) => `/library?item=${encodeURIComponent(id)}`;

  const panel = page.locator(".dodd-panel");
  const header = panel.locator(".dodd-record-header");
  const text = panel.locator(".dodd-document > [data-part='text']");
  const button = (name) => panel.getByRole("button", { name, exact: true });
  const row = (id) => page.locator(".dodd-page .dodd-row", { has: page.locator(`a[href*="${encodeURIComponent(id)}"]`) });
  const textIn = (locator, part) => eventually(async () => assert.match((await locator.textContent({ timeout: 1000 })) ?? "", part));

  // Without a reload: a mark on the window survives, and the document never leaves the screen.
  const watch = () =>
    page.evaluate(() => {
      window.__gone = 0;
      new MutationObserver(() => { if (!document.querySelector(".dodd-panel .dodd-document")) window.__gone += 1; }).observe(document.body, { childList: true, subtree: true });
    });
  const stayed = async () => assert.equal(await page.evaluate(() => window.__gone), 0, "the document stayed on the screen, on the same page");
  const historyLength = () => page.evaluate(() => history.length);
  const scrolled = () =>
    page.evaluate(() => [window.scrollY, ...[...document.querySelectorAll(".app, .dodd-panel, .dodd-panel *")].map((e) => e.scrollTop).filter(Boolean)].map(Math.round));
  // On a phone the document covers the page and its menu; there a change of the file does it.
  const refresh = async (file) => {
    if (!phone) return page.keyboard.press("r");
    fs.utimesSync(file, new Date(), new Date());
  };
  // Now and then no reading followed "r", and nobody could say why: a failure tells which keys the page heard and what it asked for.
  const seen = [];
  await page.exposeFunction("__heard", (key) => seen.push(key));
  await page.addInitScript(() => addEventListener("keydown", (e) => window.__heard(`${e.key} on ${e.target.tagName}${e.defaultPrevented ? ", already handled" : ""}`)));
  const note = (r, what) => /library\/record|scope=web/.test(r.url()) && seen.push(`${what} ${new URL(r.url()).pathname}`);
  page.on("request", (r) => note(r, "asked for")).on("response", (r) => note(r, r.status()));
  const telling = (e) => { throw new Error(`${e.message}\n  ${seen.slice(-20).join("\n  ")}`); };
  // A file written by the test reaches the list a moment later.
  const open = (url, ready) =>
    eventually(
      async () => {
        await go(url);
        await ready.waitFor({ state: "visible", timeout: 2000 });
      },
      { timeout: 45_000, every: 500 },
    );

  try {
    put(report, `---\ntitle: Own change report ${kind}\ndate: 2099-01-01\nreviewed: false\n---\n\n# Own change report\n\nThe first text of the report.\n`);
    put(mission, `---\ntype: mission\nstatus: active\ncreated: "2099-01-02"\n---\n\n# Mission: Own change ${kind}\n\n${LONG_BODY}\n`);

    // A status that was changed elsewhere shows in the header and in the list. It is not changed here: the header leads to the mission.
    await open(`${at(missionId)}&status=complete`, panel.getByRole("link", { name: "Open mission" }));
    assert.equal(await row(missionId).count(), 0, "it is not complete yet");
    await textIn(header, /Active/);
    await text.locator("p", { hasText: "Paragraph 30." }).evaluate((e) => e.scrollIntoView({ block: "center" }));
    const place = await scrolled();
    assert.ok(place.some((n) => n > 0), "the document is scrolled");
    const steps = await historyLength();
    await watch();
    edit((t) => t.replace("status: active", "status: complete"));
    await textIn(header, /Complete/);
    await eventually(async () => assert.equal(await row(missionId).count(), 1, "the list has it among the complete ones"));
    assert.equal(await historyLength(), steps, "no extra step for Back");
    assert.deepEqual(await scrolled(), place, "the scroll position stays");
    await stayed();

    // The page's own refresh reads the open document again.
    edit((t) => t.replace("Paragraph 31.", "Written on disk after the page was opened.\n\nParagraph 31."));
    const before = await scrolled();
    await refresh(mission);
    await textIn(text, /Written on disk after the page was opened\./);
    if (!phone) assert.deepEqual(await scrolled(), before, "the scroll position stays"); // the phone's menu takes the focus
    await stayed();

    // A reading that fails after a change leaves the document; a first reading that fails says so.
    await page.route("**/api/library/record?*", (route) => route.fulfill({ status: 500, body: "{}" }));
    await Promise.all([page.waitForResponse((r) => r.url().includes("/api/library/record") && r.status() === 500), refresh(mission)]).catch(telling);
    await settle(page);
    await panel.getByText("This document can't be read now. What you see is from before.").waitFor();
    await textIn(text, /Written on disk after the page was opened\./);
    await stayed();
    await go(at(reportId));
    await panel.getByText("This document can't be read", { exact: true }).waitFor({ state: "visible" });
    await page.unroute("**/api/library/record?*");

    // "Mark read" changes the button, the header and the file, and "m" changes them back.
    await open(at(reportId), button("Mark read"));
    const reviewed = (now) => eventually(() => assert.match(fs.readFileSync(report, "utf8"), new RegExp(`^reviewed: ${now}$`, "m")));
    await textIn(header, /Unread/);
    await watch();
    await settled(page);
    await button("Mark read").click();
    await button("Mark unread").waitFor();
    await textIn(header.locator(".dodd-library-read"), /^Read$/);
    await reviewed(true);
    if (!phone) {
      await page.keyboard.press("m");
      await button("Mark read").waitFor();
      await textIn(header.locator(".dodd-library-read"), /^Unread$/);
      await reviewed(false);
    }
    await stayed();

    // The results of a typed search change too.
    if (!phone) {
      await Promise.all([page.waitForResponse((r) => r.url().includes("/api/search?")), page.getByRole("searchbox", { name: "Search the library" }).fill(`Own change report ${kind}`)]);
      const unread = row(reportId).getByRole("img", { name: "Unread" });
      await unread.waitFor();
      await button("Mark read").click();
      await button("Mark unread").waitFor();
      await unread.waitFor({ state: "detached" });
    }
  } finally {
    fs.rmSync(path.dirname(mission), { recursive: true, force: true });
    fs.rmSync(path.join(content, "ops-runs", "own-change"), { recursive: true, force: true });
  }
});

// The days of the list on a fixed clock, shortly after and before midnight, in a zone far ahead of UTC and one far
// behind it. Each runs as the server does (the process in the workspace's zone) and as a browser elsewhere (the process
// in UTC, the zone passed in).
const DAYS = [
  // zone, the clock, the file's last change, what its row says
  ["Pacific/Kiritimati", "2026-12-22T11:00:00Z", "2026-12-21T10:30:00Z", "yesterday"], // 01:00 on the 23rd there, the file from 00:30 on the 22nd
  ["Pacific/Kiritimati", "2026-12-22T11:00:00Z", "2026-12-21T09:30:00Z", "2 days ago"], // 23:30 on the 21st
  ["Pacific/Pago_Pago", "2026-12-23T10:00:00Z", "2026-12-21T11:30:00Z", "yesterday"], // 23:00 on the 22nd there, the file from 00:30 on the 21st
  ["Pacific/Pago_Pago", "2026-12-23T10:00:00Z", "2026-12-21T10:30:00Z", "2 days ago"],
];

test("library.day: a row counts the days of the workspace", () => {
  const script = `
    import { createElement as h } from "react";
    import { renderToStaticMarkup } from "react-dom/server";
    globalThis.React = await import("react");
    const load = async (file) => { const m = await import(file); return m.default ?? m; };
    const { libraryAt } = await load("./scripts/lib/library-at.ts");
    const [zone, cases] = JSON.parse(process.argv[1]);
    console.log(JSON.stringify(cases.map(([, now, changed]) => />([^<]*)<\\/time>/.exec(libraryAt({ now, zone, rows: [{ id: "a.md", kind: "learning", title: "A", at: Date.parse(changed) }] }))?.[1])));
  `;
  for (const zone of new Set(DAYS.map((d) => d[0]))) {
    const cases = DAYS.filter((d) => d[0] === zone);
    for (const TZ of [zone, "UTC"]) {
      const run = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script, JSON.stringify([zone, cases])], { cwd: APP, env: { ...process.env, TZ }, encoding: "utf8", windowsHide: true });
      assert.equal(run.status, 0, run.stderr);
      assert.deepEqual(JSON.parse(run.stdout.trim().split("\n").pop()), cases.map((d) => d[3]), `${zone}, the process in ${TZ}`);
    }
  }
});
