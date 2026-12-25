// Case 18, inbox and review behaviour. V60-14: a capture never clears, and never saves again, text typed after it was
// sent (the save is held back, as on a slow tunnel); a failed save gives the note back. V60-15: Inbound's archive says what it does, warns that a decision request leaves
// Review too, and Undo puts it back in both. V60-26: before the first approval Review says that activation is paused,
// and the notice has a visible way in.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { expectTargets } from "../lib/assertions.mjs";
import { escapeIsBack } from "../lib/device.mjs";
import { expectAccessible } from "../lib/list-page.mjs";
import { eventually } from "../lib/page.mjs";
import { flow } from "../lib/spec.mjs";

flow("capture.drafts", { server: "rw" }, async ({ page, kind, phone, base, go }) => {
  const stamp = `${kind} ${Date.now() % 100000}`;
  let refusal = null; // the next save is refused once this resolves
  let held = null; // the answer to a save waits for this
  let posts = 0;
  const refuseNext = () => { let now; refusal = new Promise((r) => { now = r; }); return now; };
  await page.route("**/api/inbox", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    posts += 1;
    if (refusal) {
      const due = refusal;
      refusal = null;
      await due;
      return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "E2E refused." }) });
    }
    const answer = await route.fetch();
    await held;
    await route.fulfill({ response: answer }).catch(() => {});
  });
  const posted = () => page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/api/inbox"));
  const texts = async () => {
    const body = await (await page.request.get(`${base}/api/inbox`)).json();
    return (Array.isArray(body) ? body : body.notes ?? []).map((n) => JSON.stringify(n));
  };
  const count = async (part) => (await texts()).filter((t) => t.includes(part)).length;

  // A refusal is said in the dialog's words, not in the code's.
  const long = await page.request.post(`${base}/api/inbox`, { data: { text: "x".repeat(20_001) } });
  assert.deepEqual([long.status(), (await long.json()).error], [400, "The note is longer than 20,000 characters. Make it shorter, then save again."]);

  // Capture (the top bar on a desktop, the Capture tab on a phone): keep typing straight after Ctrl+Enter, as a person
  // does, while the note saves. The box takes nothing until the answer, so no words are saved twice or thrown away unseen.
  await go("/inbox");
  const open = () => (phone ? page.locator(".dodd-phone-tabs").getByRole("button", { name: /capture/i }) : page.getByRole("button", { name: "Capture", exact: true })).click();
  const box = page.locator("#capture-text");
  const closed = () => page.locator("#capture").waitFor({ state: "detached" });
  await open();
  await box.fill(`E2E first ${stamp}`);
  // The answer waits until the second press is made, so the dialog is still open for it on a slow machine too.
  let answerNow;
  held = new Promise((r) => { answerNow = r; });
  const first = posted();
  await box.press("Control+Enter");
  await box.pressSequentially("more");
  assert.equal(await box.inputValue(), `E2E first ${stamp}`, "the box took words while the note was on its way");
  await box.press("Control+Enter"); // and a second press sends nothing
  answerNow();
  await first;
  await closed();
  assert.equal(posts, 1, "the second press sent the note again");
  await eventually(async () => assert.equal(await count(`E2E first ${stamp}`), 1, "the note is saved once"));
  await open();
  assert.equal(await box.inputValue(), "", "a saved note leaves the box");

  // A failed save leaves the text where it was typed, and the dialog says why.
  const refuse = refuseNext();
  await box.fill(`E2E lost ${stamp}`);
  const failed = posted();
  await box.press("Control+Enter");
  refuse();
  await failed;
  await page.locator("#capture").getByText("E2E refused. It is not among the waiting notes of the Inbox. Your text is still here.").waitFor();
  assert.equal(await box.inputValue(), `E2E lost ${stamp}`);
  // In a window as low as a keyboard leaves it, the words stay in sight and "Save" can be scrolled to.
  const seen = page.viewportSize();
  await page.setViewportSize({ width: 360, height: 260 });
  const save = page.locator("#capture-submit");
  const inSight = (e) => { const r = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(r.left + r.width / 2, r.bottom - 4)); };
  await page.locator("#capture [data-part='foot']").hover({ position: { x: 100, y: 10 } });
  await page.mouse.wheel(0, 600);
  await eventually(async () => assert.ok(await save.evaluate(inSight), "Save is in sight"));
  assert.ok((await box.evaluate((e) => e.closest("[data-part='body']").clientHeight)) >= 90, "some lines of the note stay in sight");
  await page.setViewportSize(seen);
  const again = posted();
  await box.press("Control+Enter");
  await again;
  await closed();
  await eventually(async () => assert.equal(await count(`E2E lost ${stamp}`), 1, "sent once more, it is saved once"));
});

flow("capture.back", { kinds: ["phone"] }, async ({ page, go }) => {
  await go("/tasks");
  await escapeIsBack(page);
  const at = page.url();
  // With the box empty, then with words in it. The key is hidden from the page, so the browser makes its own close
  // request of it, as Android does of Back. The words are there again the next time.
  const tab = page.locator(".dodd-phone-tabs").getByRole("button", { name: /capture/i });
  for (const words of ["", "Ask the bank"]) {
    await tab.click();
    await page.locator("#capture-text").fill(words);
    await page.keyboard.press("Escape");
    await page.locator("#capture").waitFor({ state: "detached" });
    assert.equal(page.url(), at);
    await eventually(async () => assert.ok(await tab.evaluate((el) => el === document.activeElement), "focus is back on the Capture tab"));
  }
  await tab.click();
  assert.equal(await page.locator("#capture-text").inputValue(), "Ask the bank");
});

flow("capture.touch", { kinds: ["phone", "tablet"] }, async ({ page, kind, go }) => {
  // A tablet has the top bar, only a phone has the tabs.
  const phone = kind === "phone";
  await go("/tasks");
  await (phone ? page.locator(".dodd-phone-tabs").getByRole("button", { name: /capture/i }) : page.getByRole("button", { name: "Capture", exact: true })).click();
  await page.locator("#capture-text").waitFor();
  await expectTargets(page, { scope: "#capture" });
  await expectAccessible(page, "#capture");
  if (!phone) return;
  // On a phone "Save" goes over the whole width, as the box above it.
  const width = async (part) => (await page.locator(part).boundingBox()).width;
  assert.ok((await width("#capture-submit")) >= (await width("#capture-text")) - 2, "Save is as wide as the box");
});

flow("inbound.archive-undo", { server: "rw" }, async ({ page, base, go }) => {
  const title = "Move the nightly export job to the new storage account";
  const inReview = async () => (await (await page.request.get(`${base}/api/review/queue`)).text()).includes(title);
  assert.ok(await inReview(), "the decision request is in Review before archiving");
  await go("/inbound?source=fx-reviews&record=fx-reviews%3Apr-412");
  const panel = page.locator(".dodd-panel");
  const archive = panel.getByRole("button", { name: "Archive in Dodd", exact: true });
  await archive.waitFor();
  // Said before it is done, on every width: the words beside the button say that the request leaves Review too.
  assert.match(await panel.innerText(), /hides it here and in Review/i, "the record does not warn that the request leaves Review");
  await page.waitForTimeout(550); // the panel refuses a press right after it appeared
  await archive.click();
  const receipt = page.locator(".dodd-toasts [data-part='toast']").filter({ hasText: "Archived in Dodd, the source is unchanged" });
  await receipt.waitFor({ state: "visible" });
  await eventually(async () => assert.equal(await inReview(), false, "archiving left the request in Review"));
  await page.waitForTimeout(550);
  await receipt.getByRole("button", { name: "Undo" }).click();
  await archive.waitFor({ state: "visible" });
  await eventually(async () => assert.equal(await inReview(), true, "Undo did not put the request back in Review"));
});

flow("review.first-run", { server: "empty" }, async ({ page, go }) => {
  const ws = process.env.E2E_EMPTY_WS;
  assert.ok(ws, "E2E_EMPTY_WS names the empty workspace");
  // Before the first approval nothing is an item of the queue; the page says what is paused, and shows the set. With
  // nothing to approve it says nothing, so the notice needs a skill, taken away again for the other specs.
  const skill = path.join(ws, ".claude", "skills", "first-run");
  const made = fs.mkdirSync(skill, { recursive: true });
  fs.writeFileSync(path.join(skill, "SKILL.md"), "---\nname: first-run\ndescription: Use it.\n---\n\nFirst.\n");
  try {
    await go("/review");
    const notice = page.locator(".dodd-page .dodd-alert").filter({ hasText: "Activation is paused on this machine" });
    await notice.waitFor({ state: "visible" });
    assert.equal(await page.getByRole("button", { name: "Approve current set" }).count(), 0, "nothing can be approved unread");
    await notice.getByRole("button", { name: "Look at the set" }).click();
    await page.getByRole("region", { name: "What would be approved: Activation is paused on this machine" }).waitFor();
  } finally {
    if (made) fs.rmSync(made, { recursive: true, force: true });
  }
});
