// Case 7, system.jobs: a job opens beside the list with ?job= (B01), its panel lists run history
// (B21), a job switches off and on and the switch survives a reload, and Run now finishes on a node job. The list itself is spec 33.
import assert from "node:assert/strict";
import { expectDetailPattern, expectPersisted } from "../lib/assertions.mjs";
import { eventually } from "../lib/page.mjs";
import { settled } from "../lib/record.mjs";
import { flow } from "../lib/spec.mjs";

const DETAIL = ".dodd-panel";

flow("system.jobs", { server: "rw" }, async ({ page, phone, base, go, bug }) => {
  const job = (name) => page.getByRole("link", { name, exact: true });
  const enabled = async (id) => (await (await page.request.get(`${base}/api/jobs`)).json()).find((j) => j.id === id)?.state?.enabled;
  await go("/system");
  await job("Lessons Intake").waitFor();

  await bug("B01", "a job opens as an inspector, with ?job= and Escape and Back closing it", async () => {
    // On a phone the job is the page between the bars of the app, not a dialog that fills the screen.
    const checks = ["focus", "url", "escape", "escape-url", "back", ...(phone ? [] : ["viewport"])];
    await expectDetailPattern(page, { open: () => job("Lessons Intake").click(), reset: () => go("/system"), param: "job", detail: DETAIL, phone, checks });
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
  await settled(page);
  await bug("B21", "the detail lists earlier runs, each with its log", async () => {
    const history = detail.locator("[data-run]");
    const runs = await eventually(async () => {
      const n = await history.count();
      assert.ok(n >= 5, `the detail lists ${n} runs, expected at least 5 (the job has 7)`);
      return n;
    }, { timeout: 10_000 });
    // An earlier run (not the latest) opens its own log.
    const earlier = history.nth(Math.min(2, runs - 1));
    await earlier.click();
    assert.equal(new URL(page.url()).searchParams.get("run"), await earlier.getAttribute("data-run"));
    await eventually(async () => assert.match(await detail.locator(".dodd-log [data-part='lines']").innerText(), /\[proposals-intake\] step 40/, "the run's log did not open"));
  }, { reason: /the detail lists \d+ runs/ });

  // Switch a job off, reload, and the API and the page agree; switch it back on.
  const toggle = () => detail.getByRole("switch");
  assert.equal(await toggle().isChecked(), true, "Proposals Intake starts switched on");
  await toggle().click();
  await eventually(async () => assert.equal(await enabled("proposals-intake"), false, "the switch did not reach the config"));
  await expectPersisted(page, async () => {}, async () => {
    assert.equal(await enabled("proposals-intake"), false);
    // The job is still open. On a phone it lies over the list.
    assert.equal(await toggle().isChecked(), false);
    await page.locator(".dodd-row", { hasText: "Proposals Intake" }).getByText("Off", { exact: true }).waitFor({ state: phone ? "attached" : "visible" });
  });
  await go("/system");
  await job("Proposals Intake").click();
  await toggle().waitFor();
  await settled(page);
  await toggle().click();
  await eventually(async () => assert.equal(await enabled("proposals-intake"), true, "the job did not switch back on"));

  // Run now on a node job finishes, and the detail shows the manual run.
  await go("/system");
  await job("notes-digest").click();
  await detail.getByRole("button", { name: /run now/i }).waitFor();
  await settled(page);
  await detail.getByRole("button", { name: /run now/i }).click();
  await eventually(async () => assert.match((await detail.innerText()).replace(/\s+/g, " "), /Run of .* Started by hand · .*exit code 0/, "no finished manual run in the detail"), { timeout: 30_000 });
});
