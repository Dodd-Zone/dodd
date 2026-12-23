// Case 8, settings: Task settings (a status rename persists; manifest-backed project fields are
// read-only or save; on the phone the Save bar is on screen after an edit), the pack page and Dodd
// status are not clipped, and the copy reads right.
import assert from "node:assert/strict";
import { expectNotClipped, expectPersisted } from "../lib/assertions.mjs";
import { eventually } from "../lib/page.mjs";
import { flow } from "../lib/spec.mjs";

flow("settings", { server: "rw" }, async ({ page, kind, go, bug, write }) => {
  const save = page.getByRole("button", { name: /^save changes/i });
  await go("/tasks/settings");

  // A status rename saves, and survives a reload.
  const label = `Waiting on someone (${kind})`;
  await page.locator("input[value='Waiting']").fill(label);
  await write(() => save.click());
  await expectPersisted(page, async () => {}, async () => {
    assert.equal(await page.locator(`input[value='${label}']`).count(), 1, "the renamed status did not persist");
  });
  await page.locator(`input[value='${label}']`).fill("Waiting");
  await write(() => save.click());
  await expectPersisted(page, async () => {}, async () => assert.equal(await page.locator("input[value='Waiting']").count(), 1));

  // A project that has a manifest: its name is read-only (a row without an input), or saving works.
  await bug("B07", "a manifest-backed project field is read-only or saves", async () => {
    await go("/tasks/settings");
    const name = page.locator("input[value='Orbit mobile client']").first();
    if (!(await name.count())) {
      assert.ok(await page.getByText("Orbit mobile client").first().isVisible(), "the read-only row does not show the project");
      return;
    }
    if (!(await name.isEditable())) return;
    await name.fill(`Orbit mobile client ${kind}`);
    const res = await write(() => save.click());
    assert.ok(res.status() < 400, `Save refuses: ${(await res.text()).slice(0, 200)}`);
  }, { reason: /Save refuses/ });

  // The Save bar is on screen once there is something to save.
  await bug("B06", "the Save bar is on screen after an edit", async () => {
    await go("/tasks/settings");
    const status = page.locator("input[value='Doing']").first();
    await status.scrollIntoViewIfNeeded();
    await status.fill("Doing now");
    const vh = page.viewportSize().height;
    await eventually(async () => {
      const box = await save.boundingBox();
      assert.ok(box && box.y >= 0 && box.y + box.height <= vh, `Save is at y=${box && Math.round(box.y)}, the screen is ${vh} tall`);
    }, { timeout: 2000 });
    const covered = await save.evaluate((b) => { const r = b.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !(hit && b.contains(hit)); });
    assert.ok(!covered, "something covers the Save button");
  }, { on: ["phone"], reason: /Save is at y=/ });

  // Versions and a pack's record there are not clipped; the pack's checkout folder is long on purpose.
  await go("/system?tab=versions");
  await expectNotClipped(page, { scope: "main" });
  await go("/system?tab=versions&pack=fx-notes-pack");
  await bug("B05", "the pack page's checkout folder is not clipped", () => expectNotClipped(page, { scope: "main" }), { on: ["phone", "tablet", "laptop"], reason: /clipped: / });
  await bug("B22", "the pack page reads without a doubled word", async () => {
    // The heading's context line is in the top bar, outside main.
    const text = (await page.locator(".topbar, main").allInnerTexts()).join(" ").replace(/\s+/g, " ");
    const doubled = /\b([A-Za-z]{3,}) \1\b/i.exec(text);
    assert.ok(!doubled, `doubled word: "${doubled?.[0]}"`);
  }, { reason: /doubled word/ });
});
