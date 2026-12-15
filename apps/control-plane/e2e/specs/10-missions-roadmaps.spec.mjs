// Case 10, missions.roadmaps: a mission's row opens its inspector (B09) and the inspector keeps the
// detail pattern; the roadmaps register and a roadmap render without clipping and show their owner
// actions. (A roadmap's task chip is case 4.)
import assert from "node:assert/strict";
import { expectDetailPattern, expectNotClipped } from "../lib/assertions.mjs";
import { flow } from "../lib/spec.mjs";

// The register is the R4 split (D5): a row selects its mission into the inspector (the first row by
// default beside the list at 1241px and up, which is not an opened detail).
const DETAIL = ".rg-split:not([data-implicit]) > .rg-inspector,[role=dialog]";

flow("missions.roadmaps", { parallel: true }, async ({ page, phone, go, bug }) => {
  const mission = "Orbit release train 2.8";
  const row = () => page.locator("[data-register-row='2026-12-03-orbit-release-train']").filter({ visible: true }).first();
  const open = () => row().locator("a.rg-row-link").first().click();
  const reset = () => go("/missions");

  // The mission inspector (reached through its row) is a proper detail.
  await reset();
  await expectDetailPattern(page, { open, reset, param: "mission", detail: DETAIL, phone });

  // The mission's title opens the same inspector, not the Library; no per-row Inspect buttons (D5).
  await bug("B09", "the mission's title opens its inspector", async () => {
    await reset();
    assert.equal(await page.locator("a.mr-inspect").count(), 0, "per-row Inspect buttons are back");
    await page.locator("main a", { hasText: mission }).filter({ visible: true }).first().click();
    await page.waitForFunction(() => location.pathname !== "/missions" || new URLSearchParams(location.search).get("mission"), null, { timeout: 8000 });
    assert.equal(new URL(page.url()).pathname, "/missions", `the title leaves for ${new URL(page.url()).pathname}`);
    await page.locator(DETAIL).filter({ visible: true }).first().waitFor({ timeout: 8000 });
    assert.match(await page.locator(DETAIL).filter({ visible: true }).first().innerText(), /Orbit release train 2\.8/);
  }, { reason: /the title leaves for|per-row Inspect/ });

  // Beside the list (desktop), the first row is selected and its inspector is open without a click.
  if (!phone && (page.viewportSize()?.width ?? 0) >= 1241) {
    await reset();
    await page.locator(".rg-split[data-implicit] > .rg-inspector").first().waitFor({ timeout: 8000 });
    assert.equal(await page.locator("[data-register-row][data-selected]").count(), 1, "one row is selected by default");
  }

  await go("/missions");
  await expectNotClipped(page, { scope: "main" });
  await go("/roadmaps");
  await expectNotClipped(page, { scope: "main" });
  await go("/roadmaps/2026-q4-atlas-recovery");
  await page.getByText("Approve the maintenance window").first().waitFor();
  await expectNotClipped(page, { scope: "main" });
});
