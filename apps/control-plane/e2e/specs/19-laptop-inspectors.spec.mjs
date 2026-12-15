// Case 19, laptop.inspectors: at 1280x720 an inspector's actions are on screen without scrolling the page, and a new
// lesson's proposed values get the width. V60-24: Inbox (Archive note, Process note) and Projects (Open project).
// V60-27: Review > Lessons shows "No approved version" once, and the triggers row is above the approval footer.
// (V60-06, the Activation summary, is covered by scripts/activation-page.selftest.ts: its fixture is examples-only.)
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
  const note = page.locator(".c-inspector").last();
  await inView(note.getByRole("button", { name: /^Archive note/ }), "Archive note");
  await inView(note.getByRole("button", { name: /^Process note/ }), "Process note");

  await go("/projects?project=ATLAS");
  await inView(page.locator(".c-inspector").last().getByRole("link", { name: "Open project" }), "Open project");

  await go("/review/lessons?lesson=brand-new-lesson");
  assert.equal(await page.getByText("(not approved)").count(), 0, "a new lesson repeats (not approved) in every row");
  assert.equal(await page.getByText("No approved version").count(), 1, "a new lesson does not say once that nothing is approved");
  const triggers = await page.locator(".ll-diff tbody th", { hasText: /^triggers$/ }).boundingBox();
  const footer = await page.locator(".ll-approve").boundingBox();
  assert.ok(triggers && footer && triggers.y + triggers.height <= footer.y, `the triggers row (to ${Math.round((triggers?.y ?? 0) + (triggers?.height ?? 0))}px) is under the approval footer (from ${Math.round(footer?.y ?? 0)}px)`);
});
