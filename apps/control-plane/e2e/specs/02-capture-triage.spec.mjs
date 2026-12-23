// Case 2, capture.triage: a brain dump captured with Capture (desktop) or the Capture tab (phone)
// reads back as the same one-line note in the Inbox; processing a note makes a task, the note leaves
// the Inbox, and both survive a reload.
import assert from "node:assert/strict";
import { expectPersisted } from "../lib/assertions.mjs";
import { eventually } from "../lib/page.mjs";
import { rows } from "../lib/list-page.mjs";
import { flow } from "../lib/spec.mjs";

flow("capture.triage", { server: "rw", parallel: true }, async ({ page, base, kind, phone, go, bug, write }) => {
  // The note is made here, so a rerun on the same server finds nothing in its way.
  const title = `E2E capture from the ${kind} ${Date.now() % 100000}`;
  await go("/tasks");
  if (phone) {
    await page.locator(".dodd-phone-tabs").getByRole("button", { name: /capture/i }).click();
    const dialog = page.getByRole("dialog");
    await dialog.waitFor();
    await dialog.locator("input, textarea").first().fill(title);
    await write(() => dialog.locator("input, textarea").first().press("Enter"));
    await dialog.waitFor({ state: "hidden", timeout: 10_000 }).catch(() => {});
  } else {
    // Capture in the top bar opens the same brain dump (Q83).
    await page.getByRole("button", { name: "Capture", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.waitFor();
    await dialog.locator("input, textarea").first().fill(title);
    await write(() => dialog.locator("input, textarea").first().press("Enter"));
    await dialog.waitFor({ state: "hidden", timeout: 10_000 }).catch(() => {});
  }

  // The note is in the Inbox, and it survives a reload.
  await expectPersisted(page, () => go("/inbox"), async () => {
    await page.locator(".dodd-page .dodd-row", { hasText: title }).first().waitFor();
  });

  // It reads back as what was typed, in a dated file (the same note the desktop top bar writes).
  await bug("B08", "the captured note reads back as typed, in a dated file", async () => {
    const row = page.locator(".dodd-page .dodd-row", { hasText: title }).first();
    assert.ok(!/#/.test(await row.innerText()), `the row preview shows markup: ${(await row.innerText()).replace(/\s+/g, " ")}`);
    await row.locator("a").first().click();
    const inspector = page.locator(".c-inspector,[role=dialog]").last();
    await inspector.waitFor();
    const text = (await inspector.innerText()).replace(/\s+/g, " ");
    assert.ok(/\d{4}-\d{2}-\d{2}-[^ ]+\.md/.test(text), `the file name has no date prefix: ${text.slice(0, 120)}`);
    assert.ok(new RegExp(`Original captured text ${title}( |$)`).test(text) && !text.includes(`${title}: #`), `the original text is garbled: ${text.slice(0, 200)}`);
  }, { on: ["phone"], reason: /row preview shows markup|no date prefix|original text is garbled/ });

  // The register is in the order its dates say (newest first), not the files' modification times.
  await bug("B15", "the Inbox lists notes newest first by the date they were captured", async () => {
    await go("/inbox");
    await eventually(async () => {
      const { notes } = await (await page.request.get(`${base}/api/inbox`)).json();
      assert.ok(notes.length >= 15, `found ${notes.length} notes`);
      const dated = notes.sort((x, y) => Date.parse(y.captured) - Date.parse(x.captured)).map((n) => n.title);
      const listed = await page.locator(".dodd-page .dodd-row a").allTextContents();
      assert.deepEqual(listed, dated, `the rows run ${listed.slice(0, 6).join(", ")}`);
    });
  }, { reason: /the rows run/ });

  // Triage: process that note into a task, in the page: a preview first (nothing is made), then the result.
  const note = title;
  await go("/inbox");
  await page.locator(".dodd-page .dodd-row a", { hasText: note }).first().click();
  await page.waitForURL((u) => u.searchParams.has("note"), { timeout: 10_000 });
  const panel = page.locator(".c-inspector").last();
  await panel.getByRole("button", { name: /Process note/i }).click();
  await panel.getByRole("button", { name: /create task/i }).click();
  const opened = panel.getByRole("link", { name: /open T-\d+/i });
  await opened.waitFor({ timeout: 10_000 });
  const made = (await opened.innerText()).trim();

  // After a reload (the note is out of the Inbox) the same address names the task it became, and nothing more is made.
  await page.locator(".dodd-page .dodd-row", { hasText: note }).first().waitFor({ state: "detached", timeout: 15_000 });
  await page.reload();
  const again = page.locator(".c-inspector").last();
  await again.getByRole("heading", { name: "Processed note" }).waitFor({ timeout: 20_000 });
  assert.equal(await again.getByRole("link", { name: `${made.replace(/^Open /, "")} ${note}` }).count(), 1, `the note does not name ${made}`);
  assert.equal(await again.getByRole("button", { name: /process|create/i }).count(), 0, "a processed note can be processed again");

  await expectPersisted(page, async () => {}, async () => {
    await page.locator(".dodd-page .dodd-row", { hasText: note }).first().waitFor({ state: "detached", timeout: 10_000 });
    await go(`/tasks?q=${encodeURIComponent(note)}`);
    await rows(page).filter({ hasText: note }).first().waitFor();
    assert.equal(await rows(page).filter({ hasText: note }).count(), 1, "processing the note twice made a second task");
  });
});
