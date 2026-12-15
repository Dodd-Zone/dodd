// Case 7, system.jobs: a job opens as an inspector with ?job= (B01), its detail lists run history
// (B21), a job switches off and on and the switch survives a reload, and Run now finishes on a node job.
import assert from "node:assert/strict";
import { expectDetailPattern, expectPersisted } from "../lib/assertions.mjs";
import { eventually } from "../lib/page.mjs";
import { flow } from "../lib/spec.mjs";

// The register inspector (R4) beside the rows, not the first-row default a desktop shows, or the sheet
// and the phone page (both dialogs).
const DETAIL = ".rg-split:not([data-implicit]) > .rg-inspector,[role=dialog]";

flow("system.jobs", { server: "rw" }, async ({ page, phone, base, go, bug }) => {
  const job = (name) => page.locator(".jrow", { hasText: name }).first();
  const enabled = async (id) => (await (await page.request.get(`${base}/api/jobs`)).json()).find((j) => j.id === id)?.state?.enabled;
  await go("/system");
  await page.locator(".jrow").first().waitFor();

  await bug("B01", "a job opens as an inspector, with ?job= and Escape and Back closing it", async () => {
    await expectDetailPattern(page, { open: () => job("Lessons Intake").click(), reset: () => go("/system"), param: "job", detail: DETAIL, phone });
  }, { reason: /detail pattern: / });

  // A job row shows its recent runs as dots in a fixed column (up to 20). The fixture gives notes-digest 15 and
  // lessons-intake 13, so the strip must fit 13 or more dots; the rows load after the page's first paint.
  if (phone) {
    await bug("B25", "no job row cuts its run-history dots", async () => {
      await go("/system");
      const dots = await eventually(async () => {
        const n = await page.locator(".jrow .runs").evaluateAll((strips) => Math.max(0, ...strips.map((s) => s.querySelectorAll(".run").length)));
        assert.ok(n >= 13, `the fixture has no job row with 13 or more runs (the most is ${n})`);
        return n;
      }, { timeout: 10_000 });
      const cut = await page.locator(".jrow .runs").evaluateAll((strips) => strips.filter((s) => s.scrollWidth > s.clientWidth + 1).length);
      assert.equal(cut, 0, `${cut} run strip(s) are cut: ${dots} dots do not fit their column`);
    }, { on: ["phone"], reason: /run strip\(s\) are cut/ });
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
    await page.locator(".jrow", { hasText: "Proposals Intake" }).first().getByText(/off/i).first().waitFor();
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
