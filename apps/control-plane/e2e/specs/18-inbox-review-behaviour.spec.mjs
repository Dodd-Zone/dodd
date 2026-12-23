// Case 18, inbox and review behaviour. V60-14: a capture never clears, and never saves again, text typed after it was
// sent (the save is held back, as on a slow tunnel); a failed save gives the note back. V60-15: Inbound's archive says what it does, warns that a decision request leaves
// Review too, and Undo puts it back in both. V60-26: before the first approval Review says that activation is paused,
// and the notice has a visible way in. V60-55: the Review link under Needs you names its own list and count.
import assert from "node:assert/strict";
import { count } from "../lib/list-page.mjs";
import { eventually } from "../lib/page.mjs";
import { flow } from "../lib/spec.mjs";

const HOLD_MS = 700;

flow("capture.drafts", { server: "rw" }, async ({ page, kind, phone, base, go }) => {
  const stamp = `${kind} ${Date.now() % 100000}`;
  let refusal = null; // the next save is refused once this resolves
  const refuseNext = () => { let now; refusal = new Promise((r) => { now = r; }); return now; };
  await page.route("**/api/inbox", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    if (refusal) {
      const due = refusal;
      refusal = null;
      await due;
      return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "E2E refused." }) });
    }
    const answer = await route.fetch();
    await new Promise((r) => setTimeout(r, HOLD_MS));
    await route.fulfill({ response: answer }).catch(() => {});
  });
  const posted = () => page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/api/inbox"));
  const texts = async () => {
    const body = await (await page.request.get(`${base}/api/inbox`)).json();
    return (Array.isArray(body) ? body : body.notes ?? []).map((n) => JSON.stringify(n));
  };
  const count = async (part) => (await texts()).filter((t) => t.includes(part)).length;

  // Capture (the top bar on a desktop, the Capture tab on a phone): keep typing straight after Enter, as a person
  // does, while the first note saves. What is typed is the next note: never the first note again, never lost.
  await go("/inbox");
  if (phone) await page.locator(".dodd-phone-tabs").getByRole("button", { name: /capture/i }).click();
  else await page.getByRole("button", { name: "Capture", exact: true }).click();
  const box = page.locator("#capture-text");
  await box.waitFor();
  await box.fill(`E2E first ${stamp}`);
  const first = posted();
  await box.press("Enter");
  await box.pressSequentially(`E2E next ${stamp}`);
  await first;
  await page.waitForTimeout(300);
  assert.equal(await box.inputValue(), `E2E next ${stamp}`, "the box after the first save is not just what was typed after it");
  const second = posted();
  await box.press("Enter");
  await second;
  await eventually(async () => assert.equal(await box.inputValue(), "", "a save with nothing typed after it clears the box"));
  await eventually(async () => {
    assert.equal(await count(`E2E first ${stamp}`), 1, "the first note is saved once, and not inside the second");
    assert.equal(await count(`E2E next ${stamp}`), 1, "the second note is saved once");
  });

  // A failed save puts the note back in front of what was typed since, and the notice quotes it.
  let refuse = refuseNext();
  await box.fill(`E2E lost ${stamp}`);
  const failed = posted();
  await box.press("Enter");
  await box.pressSequentially(`E2E after ${stamp}`);
  refuse();
  await failed;
  const notice = page.getByRole("dialog").filter({ hasText: "Not saved" });
  await notice.filter({ hasText: `E2E lost ${stamp}` }).first().waitFor();
  await notice.getByRole("button", { name: "OK" }).first().click();
  assert.equal(await box.inputValue(), `E2E lost ${stamp}\nE2E after ${stamp}`, "the note that failed to save is gone from the box");

  // The notice can come up while the reader is still typing: the next space or Enter doesn't close it unread.
  refuse = refuseNext();
  await box.fill(`E2E again ${stamp}`);
  await box.press("Enter");
  await box.pressSequentially("and then");
  refuse();
  await notice.filter({ hasText: `E2E again ${stamp}` }).waitFor();
  await page.keyboard.type(" some more ");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(300);
  assert.equal(await notice.filter({ hasText: `E2E again ${stamp}` }).count(), 1, "typing on closed the notice that a save failed");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await notice.waitFor({ state: "detached" });
  assert.equal(await box.inputValue(), `E2E again ${stamp}\nand then`, "the box after the second refusal");
  if (phone) return; // no keyboard to type on with

  // A question that comes up while the reader types isn't answered by the keys meant for the field, a held Enter included.
  await go("/inbox");
  await page.getByRole("link", { name: `E2E first ${stamp}` }).click();
  const archive = page.locator(".c-inspector").getByRole("button", { name: "Archive note", exact: true });
  await archive.waitFor();
  await page.getByRole("searchbox", { name: "Search notes" }).focus();
  await archive.evaluate((b) => b.click()); // the focus stays in the field
  const question = page.getByRole("alertdialog").filter({ hasText: "Archive this note?" });
  await question.waitFor();
  for (let i = 0; i < 3; i += 1) await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await page.keyboard.type(" on ");
  await page.waitForTimeout(300);
  assert.equal(await question.count(), 1, "typing on answered a question");
  await page.keyboard.press("Escape");
  await question.waitFor({ state: "detached" });

  // After a press of the button it opens on Cancel, as before.
  await archive.click();
  await question.waitFor();
  await eventually(async () => assert.equal(await question.getByRole("button", { name: "Cancel" }).evaluate((b) => b === document.activeElement), true, "a question after a press doesn't open on Cancel"));
  await page.keyboard.press("Escape");
  await question.waitFor({ state: "detached" });
});

flow("inbound.archive-undo", { server: "rw" }, async ({ page, base, go }) => {
  const title = "Move the nightly export job to the new storage account";
  const inReview = async () => (await (await page.request.get(`${base}/api/review/queue`)).text()).includes(title);
  assert.ok(await inReview(), "the decision request is in Review before archiving");
  await go("/inbound?tab=fx-reviews");
  const archive = page.getByRole("button", { name: new RegExp(`^Archive in Dodd: ${title}`) });
  // Said before it is done, on every width: the label is visible, and the title warns about Review.
  assert.match(await archive.innerText(), /Archive in Dodd/, "the row's action is not labelled Archive in Dodd");
  assert.match((await archive.getAttribute("title")) ?? "", /Inbound and Review/, "the action does not warn that the request leaves Review");
  await archive.click();
  const receipt = page.getByRole("status").filter({ hasText: "Archived in Dodd · source unchanged" });
  await receipt.waitFor({ state: "visible" });
  assert.match(await receipt.innerText(), /out of Review/, "the receipt does not say the request left Review");
  await eventually(async () => assert.equal(await inReview(), false, "archiving left the request in Review"));
  await receipt.getByRole("button", { name: "Undo" }).click();
  await receipt.waitFor({ state: "detached" });
  await archive.waitFor({ state: "visible" });
  await eventually(async () => assert.equal(await inReview(), true, "Undo did not put the request back in Review"));
});

flow("review.first-run", { server: "empty" }, async ({ page, go }) => {
  await go("/review");
  // Before the first approval nothing is an item of the queue; the page says what is paused, and shows the set.
  const notice = page.locator(".dodd-page .dodd-alert").filter({ hasText: "Activation is paused on this machine" });
  await notice.waitFor({ state: "visible" });
  assert.equal(await page.getByRole("button", { name: "Approve current set" }).count(), 0, "nothing can be approved unread");
  await notice.getByRole("button", { name: "Look at the set" }).click();
  await page.getByRole("region", { name: "What would be approved: Activation is paused on this machine" }).waitFor();
});

for (const server of ["empty", "ro"]) {
  flow(`today.review-link.${server}`, { server }, async ({ page, go }) => {
    await go("/review");
    await page.locator(".dodd-page").waitFor();
    const needs = await eventually(async () => Number(/^\d+ of (\d+)$/.exec(await count(page))[1]));
    await go("/");
    const section = page.locator("#td-need");
    const link = section.getByRole("link", { name: /^Review changes and requests/ });
    assert.equal(await section.locator("header").getByRole("link").count(), 0, "a queue link still sits in the Needs you header, beside its count");
    const text = await link.innerText();
    assert.equal(Number(/\((\d+)\+?\)/.exec(text)?.[1]), needs, `the link says "${text}" but Review lists ${needs}`);
    await link.click();
    await page.waitForURL(/\/review$/);
  });
}
