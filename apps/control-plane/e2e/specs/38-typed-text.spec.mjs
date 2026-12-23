// What is typed into the dialogs of the shell and not sent is kept (lib/typed-text.ts): Escape, a press beside the dialog and a reload don't
// lose it, Cancel throws it away. Capture asks before that. The same for a task is in 30-tasks-list.spec.mjs.
import assert from "node:assert/strict";
import { eventually, settle } from "../lib/page.mjs";
import { flow } from "../lib/spec.mjs";

const kept = (page) => page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("dodd.typed:")));

flow("typed.capture", { server: "rw" }, async ({ page, phone, go }) => {
  const box = page.locator("#capture-text");
  const title = page.locator("#capture-title-input");
  const dialog = page.locator("#capture");
  const asks = page.getByRole("alertdialog", { name: "Discard what you typed?" });
  const open = () => (phone ? page.locator(".dodd-phone-tabs").getByRole("button", { name: /capture/i }) : page.getByRole("button", { name: "Capture", exact: true })).click();
  const closed = () => dialog.waitFor({ state: "detached" });
  await go("/inbox");
  await open();
  await box.fill("A thought that is not finished");
  await box.press("Escape");
  await closed();
  await open();
  assert.equal(await box.inputValue(), "A thought that is not finished", "Escape");
  await dialog.click({ position: { x: 4, y: 4 } });
  await closed();
  await page.reload();
  await settle(page);
  await open();
  await eventually(async () => assert.equal(await box.inputValue(), "A thought that is not finished", "a press beside it, and a reload"));

  // Cancel asks, and only a yes throws it away.
  await page.locator("#capture-cancel").click();
  await asks.getByRole("button", { name: "Keep editing" }).click();
  await asks.waitFor({ state: "detached" });
  assert.equal(await box.inputValue(), "A thought that is not finished");
  await page.locator("#capture-cancel").click();
  await asks.getByRole("button", { name: "Discard" }).click();
  await closed();
  assert.deepEqual(await kept(page), []);

  // The full form comes back as itself, with the focus in it.
  await open();
  assert.equal(await box.inputValue(), "");
  await page.locator("#capture-more").click();
  await title.fill("Half a title");
  await title.press("Escape");
  await closed();
  await open();
  assert.equal(await title.inputValue(), "Half a title");
  assert.equal(await title.evaluate((e) => e === document.activeElement), true);
  await page.locator("#capture-cancel").click();
  await asks.getByRole("button", { name: "Discard" }).click();
  await closed();
  await open();
  await box.waitFor();
  await page.locator("#capture-cancel").click();
  await closed();
  assert.equal(await asks.count(), 0, "nothing typed, nothing to ask");
});

flow("typed.process", { server: "rw", kinds: ["desktop"] }, async ({ page, base, go }) => {
  const note = await (await page.request.post(`${base}/api/inbox`, { headers: { Origin: base }, data: { text: `A note to process ${Date.now() % 100000}`, source: "capture" } })).json();
  assert.ok(note.id, JSON.stringify(note));
  const title = page.locator("#process-title-input");
  const open = async () => {
    await page.locator("#reader").getByRole("button", { name: "Process", exact: true }).click();
    await eventually(async () => assert.notEqual(await title.inputValue(), ""));
  };
  await go(`/library?item=${encodeURIComponent(note.id)}`);
  await open();
  const was = await title.inputValue();
  await title.fill("A better title");
  await title.press("Escape");
  await page.locator("#process").waitFor({ state: "detached" });
  await open();
  assert.equal(await title.inputValue(), "A better title");
  await page.locator("#process-cancel").click();
  await open();
  assert.equal(await title.inputValue(), was, "Cancel throws it away");
});
