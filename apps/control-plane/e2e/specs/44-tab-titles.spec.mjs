// What the browser's tab says at the addresses of a project, a mission, a task, a Library item and a record that isn't there: what each is called,
// from the first answer of the server on. The rules: scripts/page-titles.selftest.ts.
import assert from "node:assert/strict";
import { eventually } from "../lib/page.mjs";
import { flow } from "../lib/spec.mjs";

const ATLAS = "Atlas reporting platform";

flow("tab-titles.addresses", { kinds: ["desktop"] }, async ({ page, go }) => {
  const sent = async (url) => (await page.request.get(new URL(url, page.url()).href)).text();
  const says = (title) => eventually(async () => assert.equal(await page.title(), `${title} · Dodd`));

  // Each tab of a project has a title of its own.
  await go("/projects/ATLAS?tab=overview");
  await says(`${ATLAS} · Projects`);
  const strip = page.locator(".dodd-project .dodd-tabs");
  const tabs = await strip.locator("a").evaluateAll((all) => all.map((a) => [a.getAttribute("href"), a.textContent.trim().replace(/ \(.+\)$/, "")]));
  assert.ok(tabs.length >= 6, JSON.stringify(tabs));
  for (const [href, name] of tabs) {
    const title = name === "Overview" ? `${ATLAS} · Projects` : `${name} · ${ATLAS} · Projects`;
    assert.ok((await sent(href)).includes(`<title>${title} · Dodd</title>`), `${href}: ${title}`);
  }
  await strip.getByRole("link", { name: "Missions", exact: true }).click();
  await says(`Missions · ${ATLAS} · Projects`);

  // A record's own page has its title from the server, and keeps it: each title that the tab has had is noted.
  await page.addInitScript(() => {
    window.titles = [];
    new MutationObserver(() => { if (document.title && window.titles.at(-1) !== document.title) window.titles.push(document.title); }).observe(document, { subtree: true, childList: true, characterData: true });
  });
  for (const [url, title] of [
    ["/missions/2026-12-03-orbit-release-train", "Orbit release train 2.8 · Work · Missions"],
    ["/tasks/T-0016", null],
    ["/library/item/vault/learnings/export-checksums/README.md", "Export checksums are computed twice · Knowledge · Library"],
  ]) {
    if (title) assert.ok((await sent(url)).includes(`<title>${title} · Dodd</title>`), url);
    await go(url);
    await page.locator("h1").first().waitFor();
    if (title) await says(title);
    // The name of an open record is cut at 40 signs, so a task's title is only compared with its id.
    const had = await page.evaluate(() => window.titles);
    assert.equal(had.length, 1, `${url} had ${JSON.stringify(had)}`);
    assert.doesNotMatch(had[0], /T-0016|2026-12-03|export-checksums/);
  }

  // One that no source has.
  await go("/inbound?record=fx-reviews%3Apr-0");
  await says("Record not found · Work · Inbound");
});
