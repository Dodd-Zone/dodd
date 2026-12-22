// Case 11, library: the pages of the Library render without clipping, an item opens beside the list with a URL,
// and Back closes it. (A missing item is case 1, B13; the list itself is 35-library-list.) What the Library
// changes itself, or is asked to refresh, shows in the open document without a reload; the list counts days in the workspace's zone.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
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
  for (const url of ["/library/lessons", "/library/lessons?tab=lessons", "/library/lessons?tab=recurring", "/library/proposals", "/library/health", "/library/next", "/library/project-context"]) {
    assert.ok((await go(url)).status() < 400, `${url} answers`);
    await expectNotClipped(page, { scope: "main" });
  }

  // The Knowledge pages' links and copy buttons are 44px targets on a phone (B19 for Knowledge).
  if (phone) {
    for (const url of ["/library", "/library/lessons", "/library/lessons?tab=lessons", "/library/proposals", "/library/health", "/library/next", "/library/project-context"]) {
      await go(url);
      await page.locator("h1").first().waitFor({ state: "visible" });
      await expectTargets(page, { scope: "main", allow: ".dodd-row" });
    }
  }

  // Health is one page (Q97); the old Knowledge tab comes to it.
  // The redirect arrives as a second document: wait for it instead of settling the first one.
  await page.goto("/library/knowledge", { waitUntil: "commit" });
  await page.waitForURL((u) => u.pathname === "/library/health", { timeout: 20_000 });
  await settle(page);
  assert.equal(new URL(page.url()).pathname, "/library/health", "/library/knowledge lands on Health");
  await page.locator("#health-knowledge").waitFor({ state: "attached" });
  assert.ok(await page.getByRole("heading", { name: "Content" }).isVisible(), "Health has its Content band");

  // Candidates, Lessons and Recurring are one switch (Q98).
  await go("/library/lessons");
  const sw = page.getByRole("group", { name: "Lesson sections" });
  await sw.waitFor({ state: "visible" });
  assert.deepEqual((await sw.locator("a").allInnerTexts()).map((t) => t.replace(/\s+\d+$/, "").trim()), ["Candidates", "Lessons", "Recurring"], "the switch has three segments");

  // An item opens beside the list with a URL; Back closes it and stays on the page.
  await go("/library?type=learning");
  await page.locator(".dodd-page .dodd-row a", { hasText: "Export checksums are computed twice" }).first().click();
  await page.waitForURL(/item=/);
  await page.locator(".c-inspector").waitFor({ state: "visible" });
  assert.ok(decodeURIComponent(page.url()).includes(ITEM), "the URL names the item");
  await page.goBack();
  await page.waitForURL((u) => !u.search.includes("item="));
  assert.equal(new URL(page.url()).pathname, "/library", "Back stays in the Library");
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

  const badge = page.locator(".reader-toolbar .status-badge");
  const field = (name) => page.locator(".meta-field", { has: page.locator(`dt:text-is("${name}")`) }).locator("dd");
  const row = (id) => page.locator(".dodd-page .dodd-row", { has: page.locator(`a[href*="${encodeURIComponent(id)}"]`) });
  const textIn = (locator, part) => eventually(async () => assert.match((await locator.textContent({ timeout: 1000 })) ?? "", part));

  // Without a reload: a mark on the window survives, and the document never gives way to a placeholder.
  const watch = () =>
    page.evaluate(() => {
      window.__placeholders = [];
      new MutationObserver(() => {
        const p = document.querySelector("#reader > .placeholder");
        if (p) window.__placeholders.push(p.textContent);
      }).observe(document.querySelector(".c-inspector-body"), { childList: true, subtree: true });
    });
  const stayed = async () => assert.deepEqual(await page.evaluate(() => window.__placeholders), [], "the document stayed on the screen, on the same page");
  const historyLength = () => page.evaluate(() => history.length);
  const scrolled = () =>
    page.evaluate(() => [window.scrollY, ...[...document.querySelectorAll(".app, .c-inspector, .c-inspector *")].map((e) => e.scrollTop).filter(Boolean)].map(Math.round));
  const details = async () => {
    const toggle = page.locator(".meta-toggle");
    if ((await toggle.isVisible()) && (await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  };
  // Events rather than clicks, so that choosing a status does not move what is scrolled.
  const choose = async (status) => {
    await page.locator("#status-changer").dispatchEvent("click");
    await page.locator(`.status-menu button[data-status="${status}"]`).dispatchEvent("click");
    await page.getByRole("alertdialog").waitFor({ state: "visible" });
  };
  const confirm = (status) => page.getByRole("button", { name: `Make it ${status}` }).dispatchEvent("click");
  // On a phone the document covers the page and its menu; there a change of the file does it.
  const refresh = async (file) => {
    if (!phone) return page.keyboard.press("r");
    fs.utimesSync(file, new Date(), new Date());
  };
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

    // A status change shows in the head and the list; the details are those of the new reading.
    await open(`${at(missionId)}&status=complete`, page.locator("#status-changer"));
    assert.equal(await row(missionId).count(), 0, "it is not complete yet");
    await textIn(badge, /active/);
    await page.locator("#reader .markdown p", { hasText: "Paragraph 30." }).evaluate((e) => e.scrollIntoView({ block: "center" }));
    const place = await scrolled();
    assert.ok(place.some((n) => n > 0), "the document is scrolled");
    const steps = await historyLength();
    await watch();
    await choose("complete");
    edit((t) => t.replace("status: active", "status: active\nread_again: seen after the change")); // only a new reading shows it
    await confirm("complete");
    await textIn(badge, /complete/);
    await textIn(field("read again"), /seen after the change/);
    await eventually(async () => assert.equal(await row(missionId).count(), 1, "the list has it among the complete ones"));
    assert.match(fs.readFileSync(mission, "utf8"), /status: complete/, "the change was saved");
    assert.equal(await historyLength(), steps, "no extra step for Back");
    assert.deepEqual(await scrolled(), place, "the scroll position stays");
    await stayed();

    // A change the server refuses says why, and the badge shows what the file says.
    await choose("on-hold");
    edit((t) => t.replace("status: complete", "status: on-hold"));
    await confirm("on-hold");
    const notice = page.getByRole("dialog", { name: "Move failed" });
    await textIn(notice, /mission is already on-hold/);
    await notice.getByRole("button", { name: "OK" }).click();
    await textIn(badge, /on-hold/);

    // The page's own refresh reads the open document again.
    edit((t) => t.replace("Paragraph 31.", "Written on disk after the page was opened.\n\nParagraph 31."));
    const before = await scrolled();
    await refresh(mission);
    await page.locator("#reader .markdown", { hasText: "Written on disk after the page was opened." }).waitFor({ state: "visible" });
    await textIn(badge, /on-hold/);
    if (!phone) assert.deepEqual(await scrolled(), before, "the scroll position stays"); // the phone's menu takes the focus
    await stayed();

    // A reading that fails after a change leaves the document; a first reading that fails says so.
    await page.route("**/api/items/render?*", (route) => route.fulfill({ status: 500, body: "{}" }));
    await Promise.all([page.waitForResponse((r) => r.url().includes("/api/items/render") && r.status() === 500), refresh(mission)]);
    await settle(page);
    await page.locator("#reader .markdown", { hasText: "Written on disk after the page was opened." }).waitFor({ state: "visible" });
    await page.getByText("This document can't be read now. This is its text from before.").waitFor();
    await stayed();
    await go(at(reportId));
    await page.getByText("This document can't be read", { exact: true }).waitFor({ state: "visible" });
    await page.unroute("**/api/items/render?*");

    // "Mark read" changes the button and the details, and "m" changes both back.
    await open(at(reportId), page.locator("#toggle-read"));
    await textIn(page.locator("#toggle-read"), /Mark read/);
    await details();
    await textIn(field("reviewed"), /no/);
    await watch();
    await page.locator("#toggle-read").click();
    await textIn(page.locator("#toggle-read"), /Mark unread/);
    await textIn(field("reviewed"), /yes/);
    if (!phone) {
      await page.keyboard.press("m");
      await textIn(page.locator("#toggle-read"), /Mark read/);
      await textIn(field("reviewed"), /no/);
    }
    await stayed();

    // The results of a typed search change too.
    if (!phone) {
      await Promise.all([page.waitForResponse((r) => r.url().includes("/api/search?")), page.getByRole("searchbox", { name: "Search the library" }).fill(`Own change report ${kind}`)]);
      const unread = row(reportId).getByRole("img", { name: "Unread" });
      await unread.waitFor();
      await page.locator("#toggle-read").click();
      await textIn(page.locator("#toggle-read"), /Mark unread/);
      await unread.waitFor({ state: "detached" });
    }

    // What is typed in the note editor stays through a refresh. The note is only read: nothing is saved.
    const note = fs.readdirSync(path.join(content, "inbox")).filter((f) => /-note-\d+\.md$/.test(f)).sort()[0];
    await go(at(`inbox/${note}`));
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    const typed = page.locator(".reader-body textarea").first();
    await typed.fill("Typed and not saved.");
    await typed.blur();
    await watch();
    await Promise.all([page.waitForResponse((r) => r.url().includes("/api/items/render")), refresh(path.join(content, "inbox", note))]);
    await settle(page);
    assert.equal(await typed.inputValue(), "Typed and not saved.");
    await stayed();

    // Deleting a note does not ask for the deleted document again.
    const goneId = `inbox/2099-01-03-own-change-${kind}.md`;
    put(path.join(content, goneId), `---\ntitle: Own change note ${kind}\ntype: inbox\n---\n\nTo delete.\n`);
    await open(at(goneId), page.locator(".reader-actions").getByRole("button", { name: /^Delete note/ }));
    const asked = [];
    page.on("request", (r) => r.url().includes("/api/items/render") && decodeURIComponent(r.url()).includes(goneId) && asked.push(r.url()));
    await page.locator(".reader-actions").getByRole("button", { name: /^Delete note/ }).click();
    await page.getByRole("button", { name: "Delete", exact: true }).click();
    await page.waitForURL((u) => u.searchParams.get("item") !== goneId);
    await eventually(async () => assert.equal(await row(goneId).count(), 0));
    await settle(page);
    assert.deepEqual(asked, [], "the deleted note is not asked for");
  } finally {
    fs.rmSync(path.dirname(mission), { recursive: true, force: true });
    fs.rmSync(path.join(content, "ops-runs", "own-change"), { recursive: true, force: true });
    fs.rmSync(path.join(content, "inbox", `2099-01-03-own-change-${kind}.md`), { force: true });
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
