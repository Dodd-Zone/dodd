// Case 7, system.jobs: a job opens as an inspector with ?job= (B01), its detail lists run history
// (B21), a job switches off and on and the switch survives a reload, and Run now finishes on a node job. The list itself is spec 33.
import assert from "node:assert/strict";
import { expectDetailPattern, expectPersisted } from "../lib/assertions.mjs";
import { eventually } from "../lib/page.mjs";
import { flow } from "../lib/spec.mjs";

// The register inspector (R4) beside the rows, or the sheet and the phone page (both dialogs).
const DETAIL = ".rg-inspector,[role=dialog]";

flow("system.jobs", { server: "rw" }, async ({ page, phone, base, go, bug }) => {
  const job = (name) => page.getByRole("link", { name, exact: true });
  const enabled = async (id) => (await (await page.request.get(`${base}/api/jobs`)).json()).find((j) => j.id === id)?.state?.enabled;
  await go("/system");
  await job("Lessons Intake").waitFor();

  await bug("B01", "a job opens as an inspector, with ?job= and Escape and Back closing it", async () => {
    await expectDetailPattern(page, { open: () => job("Lessons Intake").click(), reset: () => go("/system"), param: "job", detail: DETAIL, phone });
  }, { reason: /detail pattern: / });

  // The fixture gives notes-digest 15 runs and lessons-intake 13; a row shows the last ten.
  if (phone) {
    await bug("B25", "no job row cuts its run-history dots", async () => {
      await go("/system");
      const strips = await page.locator(".dodd-job .dodd-run-dots").evaluateAll((all) => all.map((s) => ({ dots: s.querySelectorAll("[data-part='dot']").length, over: s.scrollWidth - s.clientWidth })));
      assert.ok(strips.some((s) => s.dots >= 10), JSON.stringify(strips));
      assert.deepEqual(strips.filter((s) => s.over > 1), [], "a run strip is cut");
    }, { on: ["phone"], reason: /a run strip is cut/ });
  }

  await go("/system");
  await job("Proposals Intake").click();
  const detail = page.locator(DETAIL).last();
  await detail.waitFor();
  await bug("B21", "the detail lists earlier runs, each with its log", async () => {
    const history = detail.locator(".jd-runs > li");
    const runs = await eventually(async () => {
      const n = await history.count();
      assert.ok(n >= 5, `the detail lists ${n} runs, expected at least 5 (the job has 7)`);
      return n;
    }, { timeout: 10_000 });
    // An earlier run (not the latest) opens its own log.
    const earlier = history.nth(Math.min(2, runs - 1));
    await earlier.getByRole("button", { name: /^log$/i }).click();
    await eventually(async () => assert.match(await earlier.locator(".log").innerText(), /\[proposals-intake\] step 40/, "the run's log did not open"));
  }, { reason: /the detail lists \d+ runs/ });

  // Switch a job off, reload, and the API and the page agree; switch it back on.
  const toggle = () => detail.getByRole("switch");
  assert.equal(await toggle().getAttribute("aria-checked"), "true", "Proposals Intake starts switched on");
  await toggle().click();
  await eventually(async () => assert.equal(await enabled("proposals-intake"), false, "the switch did not reach the config"));
  await expectPersisted(page, async () => {}, async () => {
    assert.equal(await enabled("proposals-intake"), false);
    await page.locator(".dodd-row", { hasText: "Proposals Intake" }).getByText("Off", { exact: true }).waitFor();
  });
  await go("/system");
  await job("Proposals Intake").click();
  await toggle().click();
  await eventually(async () => assert.equal(await enabled("proposals-intake"), true, "the job did not switch back on"));

  // Run now on a node job finishes, and the detail shows the manual run.
  await go("/system");
  await job("notes-digest").click();
  await detail.getByRole("button", { name: /run now/i }).click();
  await eventually(async () => assert.match((await detail.innerText()).replace(/\s+/g, " "), /LAST RUN\s*success[^·]*· manual/i, "no finished manual run in the detail"), { timeout: 30_000 });
});
