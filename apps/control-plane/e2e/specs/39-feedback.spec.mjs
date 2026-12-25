// The Feedback dialog (frame 0067): from the menu, More and the palette; what it attaches, what it keeps of
// what was typed, and what the technical details hold. The reports are the owner's own, so none waits in Review.
import assert from "node:assert/strict";
import os from "node:os";
import { escapeIsBack } from "../lib/device.mjs";
import { expectNotClipped, expectTargets } from "../lib/assertions.mjs";
import { eventually } from "../lib/page.mjs";
import { settled } from "../lib/record.mjs";
import { flow } from "../lib/spec.mjs";

const writable = { server: "rw" };
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const dialog = (page) => page.getByRole("dialog", { name: "Feedback" });
const field = (page, name) => dialog(page).getByRole("textbox", { name, exact: true });
const button = (page, name) => dialog(page).getByRole("button", { name, exact: true });
const attached = (page) => dialog(page).getByRole("group", { name: "Attached" });
const opener = (page, phone) => (phone ? page.locator('.dodd-phone-tabs [data-action="more"]') : page.locator(".dodd-rail").getByRole("button", { name: "Feedback", exact: true }));
async function open(page, phone) {
  await opener(page, phone).click();
  if (phone) await page.getByRole("dialog", { name: "More" }).getByRole("button", { name: "Feedback", exact: true }).click();
  await dialog(page).waitFor();
  await settled(page);
}
const reports = async (page) => (await page.request.get("/api/feedback")).json();
const kept = async (page, words) => (await reports(page)).reports.find((r) => r.happened.includes(words));
const focusedName = (page) => page.evaluate(() => document.activeElement?.getAttribute("aria-label") || document.activeElement?.textContent || "");

flow("feedback.keep", writable, async ({ page, phone, kind, go, shot }) => {
  await go("/tasks");
  await open(page, phone);
  assert.equal(await field(page, "What happened").evaluate((e) => e === document.activeElement), true, "the first words are typed at once");
  assert.equal(await attached(page).locator("[data-part='name']").innerText(), "Tasks");
  assert.equal(await dialog(page).getByRole("radio", { name: "Looks wrong" }).isChecked(), true);
  await dialog(page).getByText("This report stays in this workspace. Nothing is sent.").waitFor();
  // The server's part of the technical details, with nothing of this machine's folders or its user.
  await eventually(async () => assert.match(await field(page, "Technical details").inputValue(), /"dodd": "\d+\.\d+\.\d+/));
  const details = await field(page, "Technical details").inputValue();
  const made = JSON.parse(details);
  assert.match(made.system, /^(Windows 1[01]|macOS|Linux), Node \d+$/);
  assert.equal(made.page, "Tasks");
  for (const secret of [os.userInfo().username, os.hostname(), os.homedir(), process.cwd()]) assert.ok(!JSON.stringify(Object.values({ ...made, dodd: null })).toLowerCase().includes(secret.toLowerCase()), "a name or folder of this machine");
  await shot("open");
  await expectNotClipped(page, { scope: "dialog[open]" });
  if (phone) await expectTargets(page, { scope: "dialog[open]" });

  await button(page, "Keep in workspace").click();
  await dialog(page).getByRole("alert").filter({ hasText: "Write what happened." }).waitFor();

  const words = `The date differs (${kind}).`;
  await dialog(page).getByRole("radio", { name: "Idea" }).check();
  await field(page, "What happened").fill(`${words}\n  Second line.`);
  await field(page, "What you expected").fill("The same date.");
  await field(page, "Technical details").fill("{ only this }\n");
  await dialog(page).locator("input[type=file]").setInputFiles({ name: "note.txt", mimeType: "text/plain", buffer: Buffer.from("no picture") });
  await dialog(page).getByRole("alert").filter({ hasText: "note.txt is not a PNG, JPEG or WebP image." }).waitFor();
  await dialog(page).locator("input[type=file]").setInputFiles({ name: "big.png", mimeType: "image/png", buffer: Buffer.alloc(5 * 1024 * 1024 + 1) });
  await dialog(page).getByRole("alert").filter({ hasText: "An image may be at most 5 MB." }).waitFor();
  await dialog(page).locator("input[type=file]").setInputFiles({ name: "broken.png", mimeType: "image/png", buffer: Buffer.from("no picture") });
  await dialog(page).getByRole("alert").filter({ hasText: "broken.png could not be read as an image." }).waitFor();
  await dialog(page).locator("input[type=file]").setInputFiles({ name: "row.png", mimeType: "image/png", buffer: PNG });
  await dialog(page).getByRole("img", { name: "Your image" }).waitFor();
  await button(page, "Remove image").click();
  await dialog(page).getByRole("img").waitFor({ state: "detached" });
  await dialog(page).locator("input[type=file]").setInputFiles({ name: "row.png", mimeType: "image/png", buffer: PNG });
  await dialog(page).getByRole("img", { name: "Your image" }).waitFor();
  // An image from the clipboard is taken as a chosen one; pasted text goes into the field.
  await button(page, "Remove image").click();
  await dialog(page).getByRole("img").waitFor({ state: "detached" });
  const paste = (data) => field(page, "What you expected").evaluate((target, { image, text }) => {
    const clipboard = new DataTransfer();
    if (image) clipboard.items.add(new File([Uint8Array.from(atob(image), (c) => c.charCodeAt(0))], "pasted.png", { type: "image/png" }));
    if (text) clipboard.setData("text/plain", text);
    // false: the dialog took it, so the field gets nothing.
    return target.dispatchEvent(new ClipboardEvent("paste", { clipboardData: clipboard, bubbles: true, cancelable: true }));
  }, data);
  assert.equal(await paste({ text: "words" }), true, "text is the field's");
  assert.equal(await paste({ image: PNG.toString("base64") }), false);
  await dialog(page).getByRole("img", { name: "Your image" }).waitFor();
  await dialog(page).getByText("pasted.png").waitFor();
  await shot("filled");

  // A save that fails says why and keeps everything.
  await page.route((u) => u.pathname === "/api/feedback", (route) => (route.request().method() === "POST" ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "The report couldn't be saved: Dodd isn't allowed to write there. Nothing was changed." }) }) : route.continue()));
  await button(page, "Keep in workspace").click();
  await dialog(page).getByRole("alert").filter({ hasText: "The report couldn't be saved: Dodd isn't allowed to write there. Nothing was changed. Your text is still here." }).waitFor();
  assert.equal(await field(page, "What happened").inputValue(), `${words}\n  Second line.`);
  await dialog(page).getByRole("img", { name: "Your image" }).waitFor();
  await shot("failed-save");
  await page.unroute((u) => u.pathname === "/api/feedback");
  await page.unrouteAll();

  await field(page, "What you expected").press("Control+Enter");
  await dialog(page).waitFor({ state: "detached" });
  await page.getByText("Feedback kept", { exact: true }).waitFor();
  const report = await kept(page, words);
  assert.deepEqual(
    [report.kind, report.happened, report.expected, report.page, report.record, report.details, report.image?.type, report.state],
    ["idea", `${words}\n  Second line.`, "The same date.", "Tasks", "/tasks", "{ only this }\n", "image/png", "kept"],
  );
  // The next one starts empty.
  await open(page, phone);
  assert.equal(await field(page, "What happened").inputValue(), "");
  assert.equal(await dialog(page).getByRole("img").count(), 0);
});

flow("feedback.attach", { ...writable, kinds: ["desktop"] }, async ({ page, phone, kind, go }) => {
  await go("/tasks?task=NOPE-1&q=private+words");
  await open(page, phone);
  assert.equal(await attached(page).locator("[data-part='name']").innerText(), "Tasks · NOPE-1");
  await button(page, "Remove page and record").click();
  await attached(page).waitFor({ state: "detached" });
  assert.equal(JSON.parse(await field(page, "Technical details").inputValue()).page, undefined);
  const words = `Nothing attached (${kind}).`;
  await field(page, "What happened").fill(words);
  await field(page, "Technical details").fill("");
  await button(page, "Keep in workspace").click();
  await dialog(page).waitFor({ state: "detached" });
  const report = await kept(page, words);
  assert.deepEqual([report.page, report.record, report.details], [null, null, null], "removed and emptied stay so");
});

flow("feedback.draft", writable, async ({ page, phone, go }) => {
  await go("/tasks");
  await open(page, phone);
  await field(page, "What happened").fill("Not finished yet");
  await page.keyboard.press("Escape");
  await dialog(page).waitFor({ state: "detached" });
  // On a phone the sheet it was opened from is gone: the focus is on the tab that opens that one.
  await eventually(async () => assert.ok(await opener(page, phone).evaluate((e) => e === document.activeElement), "the focus is back on what opened it"));
  await open(page, phone);
  assert.equal(await field(page, "What happened").inputValue(), "Not finished yet");
  await page.reload();
  await settled(page);
  await open(page, phone);
  assert.equal(await field(page, "What happened").inputValue(), "Not finished yet", "a reload keeps it");
  // A key that opens a page elsewhere is a letter here, or nothing.
  await button(page, "Close").focus();
  await page.keyboard.press("3");
  await page.keyboard.press("n");
  assert.equal(new URL(page.url()).pathname, "/tasks");
  assert.equal(await page.locator("#capture").count(), 0);
  // Cancel asks first; Escape answers the question and leaves the dialog.
  await button(page, "Cancel").click();
  await dialog(page).getByText("Discard what you typed?").waitFor();
  await page.keyboard.press("Escape");
  await dialog(page).getByText("Discard what you typed?").waitFor({ state: "detached" });
  assert.equal(await field(page, "What happened").inputValue(), "Not finished yet");
  await button(page, "Cancel").click();
  await dialog(page).getByText("Discard what you typed?").waitFor();
  await page.waitForTimeout(600); // a press at once is taken for the second of a double-click
  await button(page, "Discard").click();
  await dialog(page).waitFor({ state: "detached" });
  await open(page, phone);
  assert.equal(await field(page, "What happened").inputValue(), "", "Discard gives it up");
  // Nothing typed: Cancel only closes, and a chosen kind stays for the next opening.
  await dialog(page).getByRole("radio", { name: "Idea" }).check();
  await page.keyboard.press("Escape");
  await dialog(page).waitFor({ state: "detached" });
  await open(page, phone);
  assert.equal(await dialog(page).getByRole("radio", { name: "Idea" }).isChecked(), true);
  await button(page, "Cancel").click();
  await dialog(page).waitFor({ state: "detached" });
});

// A letter typed the moment the field is there, before anything else has had its turn: the page is in the form already.
flow("feedback.at-once", { server: "ro", kinds: ["desktop"] }, async ({ page, go }) => {
  await go("/tasks");
  await settled(page);
  await page.evaluate(async () => {
    const first = () => document.querySelector("dialog[open] textarea");
    [...document.querySelectorAll(".dodd-rail button")].find((b) => b.textContent.trim() === "Feedback").click();
    for (let turns = 0; !first() && turns < 200; turns++) await Promise.resolve();
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(first(), "T");
    first().dispatchEvent(new Event("input", { bubbles: true }));
  });
  await eventually(async () => assert.equal(await field(page, "What happened").inputValue(), "T"));
  assert.equal(await attached(page).count(), 1, "the page and record stay attached");
  assert.equal(await attached(page).locator("[data-part='name']").innerText(), "Tasks");
});

// Back on a phone closes the dialog and stays on the page.
flow("feedback.back", { server: "ro", kinds: ["phone"] }, async ({ page, go }) => {
  await go("/tasks");
  await escapeIsBack(page);
  const at = page.url();
  await open(page, true);
  await page.keyboard.press("Escape");
  await dialog(page).waitFor({ state: "detached" });
  assert.equal(await page.getByRole("dialog").count(), 0, "one press, one thing: More was already gone");
  assert.equal(page.url(), at);
});

flow("feedback.palette", { server: "ro", kinds: ["desktop"] }, async ({ page, go }) => {
  await go("/tasks");
  await page.locator(".dodd-rail").getByRole("button", { name: "Feedback", exact: true }).focus();
  await page.keyboard.press("Control+k");
  await page.locator("#palette-input").fill("> feedback");
  await page.getByRole("option", { name: "Feedback" }).waitFor();
  await page.keyboard.press("Enter");
  await dialog(page).waitFor();
  await page.keyboard.press("Escape");
  await dialog(page).waitFor({ state: "detached" });
  await eventually(async () => assert.equal(await focusedName(page), "Feedback", "the focus is where it was before the palette"));
});
