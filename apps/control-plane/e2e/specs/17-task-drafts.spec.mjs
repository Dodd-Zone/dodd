// Case 17, tasks.drafts: the task editor never loses or overwrites typing. Saves are held back on purpose
// (a slow tunnel) so typing lands while one is out. V60-11: notes typed during a save, and a field typed while
// another field saves. V60-12: a save after a conflict never overwrites notes saved elsewhere. V60-80: one tap
// on Done from dirty notes saves and closes. V60-82: an empty title is refused visibly, never "Saved".
import assert from "node:assert/strict";
import { eventually } from "../lib/page.mjs";
import { flow } from "../lib/spec.mjs";

const DETAIL = ".c-inspector,.rg-split:not([data-implicit]) > .rg-inspector,[role=dialog]";

flow("tasks.drafts", { server: "rw", timeout: 180_000 }, async ({ page, kind, phone, base, go, write }) => {
  let n = 0;
  const api = `${base}/api/tasks`;
  const read = async (id) => (await page.request.get(`${api}/${id}`)).json();
  /** A task of this test's own (the rw server is shared), opened in the editor, its saves held back `delay` ms. */
  const open = async (delay = 0) => {
    const res = await page.request.post(api, { data: { title: `E2E drafts ${kind} ${++n} ${Date.now() % 100000}`, body: "start" } });
    assert.ok(res.ok(), `creating a task: ${res.status()}`);
    const task = await res.json();
    if (delay) {
      await page.route(`**/api/tasks/${task.id}`, async (route) => {
        if (route.request().method() !== "PATCH") return route.continue();
        const answer = await route.fetch();
        await new Promise((r) => setTimeout(r, delay));
        await route.fulfill({ response: answer });
      });
    }
    await go(`/tasks?view=list&task=${task.id}`);
    await page.locator(DETAIL).last().getByRole("button", { name: /^Edit$/ }).click();
    await page.getByLabel("Notes").waitFor();
    return task;
  };
  const patched = (id) => page.waitForResponse((r) => r.request().method() === "PATCH" && r.url().endsWith(`/api/tasks/${id}`));
  const state = () => page.locator(DETAIL).last().locator(".tk-save").innerText();
  const done = () => page.getByRole("button", { name: /^Done$/ });
  const readMode = () => page.getByRole("button", { name: /^Edit$/ }).waitFor({ timeout: 6_000 });

  // V60-11: notes typed while a save is out stay a draft, and Done saves them.
  {
    const t = await open(800);
    const notes = page.getByLabel("Notes");
    await notes.fill("draft A");
    const first = patched(t.id);
    await notes.press("Control+s");
    await notes.fill("draft B");
    await first;
    await eventually(async () => assert.equal(await state(), "Unsaved notes", "typing after Ctrl+S shows as saved"));
    await done().click();
    await readMode();
    await eventually(async () => assert.equal((await read(t.id)).body.trim(), "draft B", "the notes typed during the save were lost"));
  }

  // V60-11: a field typed while another field saves keeps its text and focus.
  {
    const t = await open(800);
    const saved = patched(t.id);
    await page.getByLabel("Estimate").fill("30m");
    await page.getByLabel("Estimate").press("Tab");
    await page.keyboard.type("abc-222");
    await saved;
    await page.waitForTimeout(200);
    const jira = page.getByLabel("Jira");
    assert.equal(await jira.inputValue(), "abc-222", "the Estimate save emptied the Jira field");
    assert.ok(await jira.evaluate((el) => el === document.activeElement), "the Estimate save took focus from Jira");
    await write(() => jira.press("Tab"));
    await eventually(async () => {
      const back = await read(t.id);
      assert.equal(back.estimate, "30m");
      assert.equal(back.jira, "ABC-222");
    });
  }

  // V60-12, clean notes: a conflict on another field brings in the notes saved elsewhere, so the next notes save builds on them.
  {
    const t = await open();
    const other = await page.request.patch(`${api}/${t.id}`, { data: { body: "from tab A", ifUpdated: t.updated } });
    assert.ok(other.ok(), "the other tab's save");
    await page.getByLabel("Estimate").fill("45m");
    const conflict = await write(() => page.getByLabel("Estimate").press("Tab"));
    assert.equal(conflict.status(), 409);
    const notes = page.getByLabel("Notes");
    await eventually(async () => assert.equal((await notes.inputValue()).trim(), "from tab A", "after the conflict the editor kept the old notes"));
    await notes.press("Control+End");
    await notes.pressSequentially(" plus B");
    await write(() => notes.press("Control+s"));
    assert.equal((await read(t.id)).body.replace(/\s+/g, " ").trim(), "from tab A plus B", "the other tab's notes were overwritten");
  }

  // V60-12, dirty notes: after a conflict nothing saves until the user chooses; then the choice is what is saved.
  {
    const t = await open();
    const notes = page.getByLabel("Notes");
    await notes.fill("mine");
    const other = await page.request.patch(`${api}/${t.id}`, { data: { body: "theirs", ifUpdated: t.updated } });
    assert.ok(other.ok(), "the other tab's save");
    const conflict = await write(() => notes.press("Control+s"));
    assert.equal(conflict.status(), 409);
    const alert = page.getByRole("alert").filter({ hasText: "changed somewhere else while you were editing" });
    await alert.waitFor({ state: "visible", timeout: 5_000 }).catch(() => assert.fail("the conflict over the notes is not shown"));
    await notes.press("Control+s");
    await done().click();
    await page.waitForTimeout(500);
    assert.equal((await read(t.id)).body.trim(), "theirs", "a save after the conflict overwrote the other tab's notes");
    assert.ok(await done().isVisible(), "Done closed the editor over an unresolved conflict");
    if (phone) {
      await alert.getByRole("button", { name: "Take theirs" }).click();
      assert.equal((await notes.inputValue()).trim(), "theirs");
    } else {
      await write(() => alert.getByRole("button", { name: "Keep mine" }).click());
      assert.equal((await read(t.id)).body.trim(), "mine");
    }
    await done().click();
    await readMode();
  }

  // V60-80: one tap on Done, straight from dirty notes, saves them and closes the editor.
  {
    const t = await open(800);
    await page.getByLabel("Notes").fill("one tap");
    if (phone) await done().tap();
    else await done().click();
    await readMode().catch(() => assert.fail("one tap on Done saved the notes but left the editor open"));
    assert.equal((await read(t.id)).body.trim(), "one tap");
  }

  // V60-82: an empty title is refused where it was typed, Done stays, and Put back restores it visibly.
  {
    const t = await open();
    const title = page.getByLabel("Title");
    await title.fill("   ");
    await title.press("Enter");
    await page.getByRole("alert").filter({ hasText: "A task needs a title" }).waitFor({ state: "visible", timeout: 5_000 }).catch(() => assert.fail("an empty title shows no error"));
    assert.equal(await state(), "Title needed");
    await done().click();
    await page.waitForTimeout(300);
    assert.ok(await done().isVisible(), "Done closed the editor with an empty title");
    assert.equal(await title.inputValue(), "   ", "the empty title was silently replaced");
    await page.getByRole("button", { name: "Put back" }).click();
    assert.equal(await page.getByLabel("Title").inputValue(), t.title);
    await done().click();
    await readMode();
    assert.equal((await read(t.id)).title, t.title);
  }
});
