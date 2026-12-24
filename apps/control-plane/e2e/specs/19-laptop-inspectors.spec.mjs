// Case 19, laptop.inspectors: at 1280x720 a record's actions are on screen without scrolling the page. V60-24: Inbox (Create, Delete).
// V60-27: a new lesson in Review (Approve), with its text above the bar.
import assert from "node:assert/strict";
import { flow } from "../lib/spec.mjs";

const H = 720;
const inView = async (locator, what) => {
  const box = await locator.boundingBox();
  assert.ok(box, `${what} is not on the page`);
  assert.ok(box.y >= 0 && box.y + box.height <= H, `${what} ends at ${Math.round(box.y + box.height)}px, below the ${H}px window`);
};

flow("laptop.inspectors", { kinds: ["low"] }, async ({ page, go }) => {
  await go("/inbox");
  await page.locator(".dodd-page .dodd-row a").first().click();
  const note = page.locator(".dodd-panel");
  for (const name of ["Create", "Delete"]) {
    await note.getByRole("button", { name, exact: true }).waitFor();
    await inView(note.getByRole("button", { name, exact: true }), name);
  }

  await go("/review?item=lesson:brand-new-lesson");
  const approve = note.getByRole("group", { name: "Decision" }).getByRole("button", { name: /^Approve/ });
  await approve.waitFor();
  await inView(approve, "Approve");
  const body = await note.locator("[data-part='sections'] > *").first().boundingBox(), bar = await note.locator("> [data-part='footer']").boundingBox();
  assert.ok(body.y + 80 <= bar.y, `the text begins at ${Math.round(body.y)}px, the bar at ${Math.round(bar.y)}px`);
});
