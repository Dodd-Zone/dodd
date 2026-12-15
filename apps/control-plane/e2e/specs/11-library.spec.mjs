// Case 11, library: every kind view renders without clipping, an item opens in the reader with a URL,
// and Back closes it. (A missing item is case 1, B13.)
import assert from "node:assert/strict";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { flow } from "../lib/spec.mjs";
import { settle } from "../lib/page.mjs";

const VIEWS = ["today", "all", "vault", "intel", "projects", "missions-all"];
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
    for (const url of ["/library", "/library?layout=feed", "/library/lessons", "/library/lessons?tab=lessons", "/library/proposals", "/library/health", "/library/next", "/library/project-context"]) {
      await go(url);
      await page.locator("h1").first().waitFor({ state: "visible" });
      await expectTargets(page, { scope: "main" });
    }
  }

  // The register is the front page; the feed is the same list by day (Q86).
  await go("/library");
  await page.getByRole("table", { name: "Library documents" }).waitFor({ state: "visible" });
  assert.ok((await page.locator(".kn-register tbody tr").count()) > 3, "the register lists the documents");
  await go("/library?layout=feed");
  await page.locator(".lib-day").first().waitFor({ state: "visible" });
  assert.equal(await page.locator(".kn-register").count(), 0, "the feed is not the table");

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

  // An item opens in the reader with a URL; Back closes it and stays on the page.
  await go("/library?view=all");
  await page.locator(".lib-row-hit", { hasText: "Export checksums are computed twice" }).first().click();
  await page.waitForURL(/item=/);
  await page.locator(".lib-reader").waitFor({ state: "visible" });
  assert.ok(decodeURIComponent(page.url()).includes(ITEM), "the URL names the item");
  await page.goBack();
  await page.waitForURL((u) => !u.search.includes("item="));
  assert.equal(new URL(page.url()).pathname, "/library", "Back stays in the Library");
});
