// THROWAWAY: shows once that the check in lib/spec.mjs can turn a flow red. This one flow must fail.
import { flow } from "../lib/spec.mjs";

flow("probe.pageerror", { kinds: ["desktop"] }, async ({ page, go }) => {
  await go("/");
  await page.evaluate(() => { setTimeout(() => { throw new Error("probe: thrown on purpose"); }, 0); });
  await page.waitForTimeout(500);
});
