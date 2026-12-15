// Case 5, today.decide: the owner's questions on Today (Q91). A longer question opens in a sheet whose
// options stay inside it (B04) and are real targets on the phone. A short one is answered in one tap and
// can be taken back for 5 seconds (B20): Undo drops the answer before anything is written, so the question
// is still there after a reload. Answered for real, it is gone after a reload.
import assert from "node:assert/strict";
import { expectNotClipped, expectPersisted, expectTargets } from "../lib/assertions.mjs";
import { flow } from "../lib/spec.mjs";

// Each viewport answers its own question (an answer is final, and both run on one server).
const ANSWER = {
  phone: { question: "Approve the evidence retention policy for imported statements?", option: /^yes$/ },
  desktop: { question: "Approve the Orbit 2.8.1 release notes as drafted?", option: /^yes$/i },
};
const LONG = "Which storage tier should the nightly export archive use";
/** The hold before an answer is sent (lib/today-answer.ts UNDO_MS), plus a margin. */
const HOLD_MS = 6_000;

flow("today.decide", { server: "rw", parallel: true }, async ({ page, kind, phone, base, go, bug }) => {
  // This case reloads Today four times while a write is in flight; on a loaded runner a reload can pass 15 s.
  page.setDefaultNavigationTimeout(45_000);
  const writes = [];
  page.on("request", (r) => {
    if (r.method() !== "GET" && r.url().startsWith(base) && r.url().includes("/api/decisions/")) writes.push(r.url());
  });
  /** Today with every Needs-you row unfolded. */
  const open = async () => {
    await go("/");
    await page.locator("#td-need").waitFor();
    const also = page.locator("details.td-also");
    if ((await also.count()) && !(await also.evaluate((d) => d.open))) await also.locator("summary").click();
  };
  await open();
  await page.locator(".td-need", { hasText: "Q73: Three pack repos" }).waitFor();

  await bug("B04", "long answer options wrap inside the card", async () => {
    await expectNotClipped(page, { scope: "main" });
  }, { reason: /clipped: / });

  // A longer question opens in a sheet, kept in the address; its options are real targets.
  const long = page.locator(".td-need", { hasText: LONG });
  await long.getByRole("button", { name: /Answer…/ }).click();
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("button", { name: /Cool tier from day one/ }).waitFor();
  assert.match(page.url(), /[?&]question=/, "the question sheet is not in the address");
  await expectNotClipped(page, { scope: "[role=dialog]" });
  if (phone) {
    for (const b of await sheet.locator(".td-q-opt").all()) assert.ok((await b.boundingBox()).height >= 44, "an answer option is under 44px tall");
    await expectTargets(page, { scope: "[role=dialog]" });
  }
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "detached" });
  assert.doesNotMatch(page.url(), /[?&]question=/, "closing the sheet left it in the address");

  const { question, option } = ANSWER[kind];
  const card = () => page.locator(".td-need", { hasText: question });
  await card().getByRole("button", { name: option }).waitFor();
  if (phone) await expectTargets(page, { scope: ".td-need-acts" });

  // One tap, then Undo: nothing is written, and the question is still there after a reload.
  await card().getByRole("button", { name: option }).click();
  await bug("B20", "a one-tap answer can be taken back", async () => {
    const undo = card().getByRole("button", { name: /^undo$/i });
    await undo.waitFor({ timeout: 2000 }).catch(() => { throw new Error("no confirm and no undo after a one-tap answer"); });
    await undo.click();
    await card().getByRole("button", { name: option }).waitFor({ timeout: 2000 });
    await page.waitForTimeout(HOLD_MS);
    assert.deepEqual(writes, [], "an answer taken back with Undo was still sent");
    await open();
    await card().getByRole("button", { name: option }).waitFor({ timeout: 5000 });
  }, { reason: /no confirm and no undo/ });

  // Answered for real: held for the Undo window, then written; gone after a reload.
  const answered = page.waitForResponse((r) => r.request().method() !== "GET" && r.url().startsWith(base) && r.url().includes("/api/decisions/"), { timeout: 15_000 });
  await card().getByRole("button", { name: option }).click();
  await card().getByRole("button", { name: /^undo$/i }).waitFor({ timeout: 2000 });
  const res = await answered;
  assert.ok(res.ok(), `the answer was refused: HTTP ${res.status()}`);
  await expectPersisted(page, async () => {}, async () => {
    assert.equal(await page.locator(".td-need", { hasText: question }).count(), 0, "the answered question is still listed");
  });
});
