// What is typed into Capture and not sent is kept (lib/typed-text.ts): Escape, a press beside the dialog and a reload don't lose it, and Cancel
// asks before it throws it away. The same for a task is in 39-task-panel.spec.mjs, for a note of the Inbox in 32-inbox-list.spec.mjs.
import assert from "node:assert/strict";
import { eventually, settle } from "../lib/page.mjs";
import { settled } from "../lib/record.mjs";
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
  assert.deepEqual(await asks.locator(".dodd-button").evaluateAll((all) => all.map((b) => [b.textContent, b.dataset.variant])), [["Keep editing", "primary"], ["Discard", "destructive"]], "the button that loses nothing is the main one");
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
  const title = page.locator(".dodd-panel").getByLabel("Title", { exact: true });
  // The placeholder of the page has the open note, too. The panel that comes with the list is a new one, and refuses a press right after.
  const drawn = async () => {
    await page.locator(".dodd-row[data-selected]").waitFor();
    await settle(page);
  };
  const fromLibrary = async () => {
    await go(`/library?item=${encodeURIComponent(note.id)}`);
    await page.locator(".dodd-panel").getByRole("link", { name: "Open in Inbox" }).press("Enter");
    await page.waitForURL((u) => u.pathname === "/inbox" && u.searchParams.get("note") === note.id);
    await drawn();
  };
  const at = (path) => page.waitForURL((u) => u.pathname === path);
  // Each way out of the form, and the text is there again. Closing leads back to where the note was opened from.
  const ways = {
    "the ✕": async () => { await settled(page); await page.getByRole("button", { name: "Close panel" }).click(); await at("/library"); },
    Back: async () => { await page.goBack(); await at("/library"); },
    "the menu": async () => { await page.locator('.dodd-rail a[data-page="projects"]').click(); await at("/projects"); },
    "loading again": () => page.reload(),
  };
  for (const [way, leave] of Object.entries(ways)) {
    await fromLibrary();
    await title.fill(`Typed before ${way}`);
    await leave();
    await go(`/inbox?note=${encodeURIComponent(note.id)}`);
    await drawn();
    await eventually(async () => assert.equal(await title.inputValue(), `Typed before ${way}`));
  }
});

// Typed again while the first one is on its way: the reply doesn't take the second one away. The answer is held back until it stands there.
flow("typed.meanwhile", { server: "rw", kinds: ["desktop"] }, async ({ page, go }) => {
  const held = async (url, send, typeNext) => {
    let release;
    const gate = new Promise((done) => (release = done));
    const pattern = (to) => to.pathname === url;
    await page.route(pattern, async (route) => {
      if (route.request().method() === "POST") await gate;
      await route.continue();
    });
    const answered = page.waitForResponse((r) => pattern(new URL(r.url())) && r.request().method() === "POST");
    await send();
    await typeNext();
    release();
    assert.equal((await answered).ok(), true);
    await page.unroute(pattern);
  };

  await go("/projects");
  const title = page.locator("#capture-title-input");
  const dialog = page.locator("#capture");
  const open = () => page.getByRole("button", { name: "Capture", exact: true }).click();
  await open();
  await page.locator("#capture-more").click();
  await title.fill("The first note");
  await held("/api/inbox", () => page.locator("#capture-submit").click(), async () => {
    await title.press("Escape");
    await dialog.waitFor({ state: "detached" });
    await open();
    await title.fill("The second note");
  });
  // The answer to the first one is no reason to close the second one or to go anywhere.
  await page.getByText("Saved “The first note”").first().waitFor();
  assert.deepEqual([await title.inputValue(), new URL(page.url()).pathname], ["The second note", "/projects"]);
  await title.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await page.locator("[data-part=toast]").getByRole("button", { name: "Open", exact: true }).first().press("Enter");
  await page.waitForURL("**/inbox");

  // The form of a new task is locked while it is sent, but not on the page you come back to.
  await go("/tasks");
  const task = page.getByRole("dialog", { name: "Create task" });
  const line = task.getByRole("textbox", { name: "Title" });
  const create = page.locator(".dodd-toolbar").getByRole("button", { name: "Create task" });
  await create.click();
  await line.fill("The first task");
  await held("/api/tasks", () => line.press("Enter"), async () => {
    await task.getByRole("button", { name: "Creating…" }).waitFor();
    await line.press("Escape");
    await task.waitFor({ state: "detached" });
    // With the menu: a tab beside Tasks would take its entry.
    await page.locator('.dodd-rail a[data-page="projects"]').click();
    await page.waitForURL("**/projects"); // before that, Back would leave the page before Tasks
    await page.goBack();
    await page.waitForURL("**/tasks");
    await create.click();
    await line.fill("The second task");
  });
  await settle(page);
  assert.equal(await line.inputValue(), "The second task");
});
