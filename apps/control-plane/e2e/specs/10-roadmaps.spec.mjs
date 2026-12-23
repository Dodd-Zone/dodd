// Case 10, roadmaps: the roadmaps register and a roadmap render without clipping and show their owner
// actions. (A roadmap's task chip is case 4.)
import { expectNotClipped } from "../lib/assertions.mjs";
import { flow } from "../lib/spec.mjs";

flow("roadmaps", { parallel: true }, async ({ page, go }) => {
  await go("/roadmaps");
  await expectNotClipped(page, { scope: "main" });
  await go("/roadmaps/2026-q4-atlas-recovery");
  await page.getByText("Approve the maintenance window").first().waitFor();
  await expectNotClipped(page, { scope: "main" });
});
