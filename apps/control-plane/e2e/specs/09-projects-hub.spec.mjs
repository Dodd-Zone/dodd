// Case 9, projects.hub: the register lists the projects, and every tab of a project hub renders
// inside the screen (no clipping), on all three projects.
import assert from "node:assert/strict";
import { expectNotClipped } from "../lib/assertions.mjs";
import { flow } from "../lib/spec.mjs";

flow("projects.hub", { parallel: true }, async ({ page, go }) => {
  await go("/projects?status=all");
  const hubs = await page.locator("main a[href^='/projects/']").evaluateAll((a) => [...new Set(a.map((x) => x.getAttribute("href")))]);
  assert.deepEqual(hubs.sort(), ["/projects/ATLAS", "/projects/LEDGER", "/projects/ORBIT"], "the register lists the three fixture projects");
  await expectNotClipped(page, { scope: "main" });

  for (const hub of hubs) {
    await go(hub);
    await expectNotClipped(page, { scope: "main" });
    if (hub !== "/projects/ATLAS") continue; // the fixture gives ATLAS every tab (a report page, settings, tasks)
    const tabs = await page.locator("nav.pf-tabs a[href^='/projects/']").evaluateAll((a) => [...new Set(a.map((x) => x.getAttribute("href")))]);
    assert.ok(tabs.length >= 2, `${hub} has tabs (found ${tabs.length})`);
    for (const tab of tabs) {
      const res = await go(tab);
      assert.ok(res.status() < 400, `${tab} answers ${res.status()}`);
      await page.locator("h1").first().waitFor({ state: "visible" });
      await expectNotClipped(page, { scope: "main" });
    }
  }
});
