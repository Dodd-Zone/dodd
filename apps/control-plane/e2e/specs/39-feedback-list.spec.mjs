// System > Feedback (frame 0062): the kept reports, one beside the list, what waits for Review, and rejecting a report that can't
// be read. The reports are made in the write workspace and taken away again: one that waits counts in Review.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { addFeedback } from "../fixtures/review.mjs";
import { expectNotClipped } from "../lib/assertions.mjs";
import { expectAccessible, expectCount, expectWidths } from "../lib/list-page.mjs";
import { eventually } from "../lib/page.mjs";
import { panel, settled } from "../lib/record.mjs";
import { flow } from "../lib/spec.mjs";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const row = (page, words) => page.locator(".dodd-page > [data-part='list'] .dodd-row", { hasText: words });

flow("feedback.list", { server: "rw" }, async ({ page, phone, kind, base, go, shot }) => {
  const first = process.env.E2E_RW_WS;
  assert.ok(first, "E2E_RW_WS names the write workspace");
  // A full run has a second write workspace beside the first, and this flow may be served from it.
  const ws = base === process.env.E2E_RW_ALT ? path.join(path.dirname(path.dirname(first)), "rw2", path.basename(first)) : first;
  const own = `The list is narrow (${kind})`, agents = `The button does nothing (${kind})`;
  const damaged = `F-${kind === "phone" ? "d0d0" : "dada"}00000000`;
  const folder = (id) => path.join(ws, ".dodd", "feedback", id);
  const mine = addFeedback(ws, own, {
    hours: 2, kind: "idea", expected: "Two columns.", by: { who: "me", label: null, session: null }, state: "kept", page: "Tasks", record: "/tasks?task=NOPE-1",
    details: '{ "page": "Tasks" }', image: { type: "image/png", bytes: Buffer.from(PNG, "base64").length },
  }).slice("feedback:".length);
  fs.writeFileSync(path.join(folder(mine), "image.png"), Buffer.from(PNG, "base64"));
  const theirs = addFeedback(ws, agents, { hours: 1, kind: "doesnt-work" }).slice("feedback:".length);
  fs.mkdirSync(folder(damaged), { recursive: true });
  fs.writeFileSync(path.join(folder(damaged), "report.json"), "{ broken");

  try {
    await go("/system?tab=feedback");
    await row(page, own).waitFor();
    assert.equal(await page.title(), "System · Feedback · Dodd");
    assert.match(await row(page, own).innerText(), /Idea[\s\S]*Tasks[\s\S]*Me[\s\S]*Kept/);
    assert.match(await row(page, agents).innerText(), /Doesn't work[\s\S]*Agent[\s\S]*Waiting/);
    assert.match(await row(page, damaged).innerText(), /Unknown[\s\S]*A report that can't be read[\s\S]*Can't be read/);
    assert.ok((await expectCount(page))[1] >= 3);
    if (!phone) {
      const size = page.viewportSize();
      await expectWidths(page);
      await page.setViewportSize(size);
    }
    await settled(page);
    await shot("list");
    await expectNotClipped(page, { scope: ".dodd-page" });
    await expectAccessible(page);

    // The owner's own report, with all it holds.
    await row(page, own).click();
    await panel(page).getByRole("heading", { name: own }).waitFor();
    for (const words of ["Two columns.", '{ "page": "Tasks" }', "This report stays in this workspace. Nothing is sent."]) await panel(page).getByText(words).first().waitFor();
    await panel(page).getByRole("link", { name: "Tasks · NOPE-1" }).waitFor();
    await eventually(async () => assert.equal(await panel(page).getByRole("img", { name: "The picture attached to the report" }).evaluate((img) => img.naturalWidth), 1));
    await panel(page).getByText("Image", { exact: true }).waitFor();
    assert.equal(await panel(page).getByText("Waiting for approval").count(), 0);
    assert.equal(new URL(page.url()).searchParams.get("report"), mine);
    await settled(page);
    await shot("own");
    await expectNotClipped(page, { scope: ".dodd-panel" });
    await expectAccessible(page);

    // A picture that is gone is said, not drawn broken.
    fs.rmSync(path.join(folder(mine), "image.png"));
    await go(`/system?tab=feedback&report=${mine}`);
    await panel(page).getByText("The picture can't be read.").waitFor();

    // An agent's report is decided in Review.
    await go(`/system?tab=feedback&report=${theirs}`);
    await panel(page).getByText("Waiting for approval").waitFor();
    assert.equal(await panel(page).getByRole("link", { name: "Review" }).getAttribute("href"), `/review?kind=feedback&item=feedback%3A${theirs}`);
    await panel(page).getByText("No technical details.").waitFor();
    await settled(page);
    await shot("waiting");
    if (phone) {
      // The only action of a waiting report has a finger's height.
      const box = await panel(page).getByRole("link", { name: "Review" }).boundingBox();
      assert.ok(box.height >= 44 && box.width >= 44, JSON.stringify(box));
    }

    // Filters, by the address as by the toolbar.
    await go("/system?tab=feedback&status=waiting");
    await row(page, agents).waitFor();
    assert.equal(await row(page, own).count(), 0);
    await expectCount(page);
    await go(`/system?tab=feedback&q=${encodeURIComponent("two columns")}`);
    await row(page, own).waitFor();
    assert.equal(await row(page, agents).count(), 0);

    // A report that can't be read is rejected here.
    await go(`/system?tab=feedback&report=${damaged}`);
    await panel(page).getByText("This report can't be shown: it is damaged or from a newer Dodd.").waitFor();
    await settled(page); // a panel refuses a press just after it appeared
    await panel(page).getByRole("button", { name: "Reject", exact: true }).click();
    await panel(page).getByText("Delete this report for good?", { exact: false }).waitFor();
    await settled(page);
    await shot("reject");
    // One that fails says what failed and what to do, and the report stays.
    const at = `**/api/feedback/${damaged}`;
    await page.route(at, (route) => route.fulfill({ status: 500, json: { error: "The decision couldn't be saved: another program uses the file. Nothing was changed." } }));
    await page.waitForTimeout(600); // a press at once is taken for the second of a double-click
    await panel(page).getByRole("button", { name: "Reject", exact: true }).click();
    await panel(page).getByRole("alert").filter({ hasText: "Not rejected. The decision couldn't be saved: another program uses the file. Nothing was changed. Try again in a moment." }).waitFor();
    assert.equal(fs.existsSync(folder(damaged)), true);
    await page.unroute(at);
    const again = async () => {
      await settled(page);
      await panel(page).getByRole("button", { name: "Reject", exact: true }).click();
      await panel(page).getByText("Delete this report for good?", { exact: false }).waitFor();
      await page.waitForTimeout(600);
      await panel(page).getByRole("button", { name: "Reject", exact: true }).click();
    };
    // Without an answer nobody knows whether it was rejected, so nothing is said of it.
    for (const answer of [(route) => route.abort(), (route) => route.fulfill({ status: 502, body: "Bad gateway" })]) {
      await page.route(at, answer);
      await again();
      await panel(page).getByRole("alert").filter({ hasText: "Dodd isn't answering. If it doesn't come back in a minute, start Dodd again." }).waitFor();
      assert.equal(await panel(page).getByText("Not rejected.").count(), 0);
      await page.unroute(at);
    }
    await again();
    await page.getByText("Report rejected", { exact: true }).waitFor();
    await panel(page).waitFor({ state: "detached" });
    await eventually(async () => assert.equal(await row(page, damaged).count(), 0));
    assert.equal(fs.existsSync(folder(damaged)), false);
    assert.equal(new URL(page.url()).searchParams.get("report"), null);
    if (!phone) await row(page, own).waitFor();
  } finally {
    for (const id of [mine, theirs, damaged]) fs.rmSync(folder(id), { recursive: true, force: true });
  }
});
