// Case 10, roadmaps: the roadmaps register and a roadmap render without clipping. A roadmap shows its steps; what waits
// for the owner is in Review, not on the roadmap. (A roadmap's task is case 4.)
import { expectNotClipped } from "../lib/assertions.mjs";
import { flow } from "../lib/spec.mjs";

flow("roadmaps", { parallel: true }, async ({ page, go }) => {
  await go("/roadmaps");
  await expectNotClipped(page, { scope: "main" });
  await go("/roadmaps/2026-q4-atlas-recovery");
  await page.getByText("Run the drill on staging").first().waitFor();
  await expectNotClipped(page, { scope: "main" });
});
