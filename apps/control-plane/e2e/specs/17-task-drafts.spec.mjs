// Case 17, tasks.drafts: the task editor never loses or overwrites typing. Saves are held back on purpose
// (a slow tunnel) so typing lands while one is out. V60-11: notes typed during a save, and a field typed while
// another field saves. V60-12: a save after a conflict never overwrites notes saved elsewhere. V60-80: one tap
// on Done from dirty notes saves and closes. V60-82: an empty title is refused visibly, never "Saved".
import assert from "node:assert/strict";
import { rows } from "../lib/list-page.mjs";
import { eventually } from "../lib/page.mjs";
import { flow } from "../lib/spec.mjs";

const DETAIL = ".c-inspector,[role=dialog]";

flow("tasks.drafts", { server: "rw", parallel: true, timeout: 180_000 }, async ({ page, kind, phone, base, go, write }) => {
  let n = 0;
  const api = `${base}/api/tasks`;
  const read = async (id) => (await page.request.get(`${api}/${id}`)).json();
  /** A task of this test's own (the rw server is shared), opened in the editor, its saves held back `delay` ms. */
  const open = async (delay = 0, extra = {}) => {
    const res = await page.request.post(api, { data: { title: `E2E drafts ${kind} ${++n} ${Date.now() % 100000}`, body: "start", ...extra } });
    assert.ok(res.ok(), `creating a task: ${res.status()}`);
    const task = await res.json();
    if (delay) {
      await page.route(`**/api/tasks/${task.id}`, async (route) => {
        if (route.request().method() !== "PATCH") return route.continue();
        const answer = await route.fetch();
        await new Promise((r) => setTimeout(r, delay));
        await route.fulfill({ response: answer }).catch(() => {}); // the page reloaded meanwhile: the reply is lost
      });
    }
    await go(`/tasks?task=${task.id}`);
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
      await page.getByRole("button", { name: "Take theirs" }).click();
      assert.equal((await notes.inputValue()).trim(), "theirs");
    } else {
      await write(() => page.getByRole("button", { name: "Keep mine" }).click());
      assert.equal((await read(t.id)).body.trim(), "mine");
    }
    assert.ok(await notes.evaluate((el) => el === document.activeElement), "the choice dropped focus to the page");
    await done().click();
    await readMode();
  }

  // V60-12, after a reload: a conflict shown before it is still shown, and Done still saves nothing.
  {
    const t = await open();
    const notes = page.getByLabel("Notes");
    await notes.fill("mine");
    const other = await page.request.patch(`${api}/${t.id}`, { data: { body: "theirs", ifUpdated: t.updated } });
    assert.ok(other.ok(), "the other tab's save");
    assert.equal((await write(() => notes.press("Control+s"))).status(), 409);
    await go(`/tasks?task=${t.id}`);
    await page.getByLabel("Notes").waitFor();
    assert.equal(await page.getByLabel("Notes").inputValue(), "mine", "the draft did not survive the reload");
    await page.getByRole("alert").filter({ hasText: "changed somewhere else while you were editing" }).waitFor({ state: "visible", timeout: 5_000 }).catch(() => assert.fail("the conflict was forgotten after a reload"));
    await done().click();
    await page.waitForTimeout(500);
    assert.equal((await read(t.id)).body.trim(), "theirs", "Done after a reload overwrote the other tab's notes");
    await page.getByRole("button", { name: "Take theirs" }).click();
  }

  // V60-12, one tab: a field save's reply carries the notes as the file stores them; that is no conflict.
  {
    const t = await open(800);
    const notes = page.getByLabel("Notes");
    await notes.fill("hello");
    await write(() => notes.press("Control+s"));
    await page.getByLabel("Estimate").fill("30m");
    const fieldSave = patched(t.id);
    await page.getByLabel("Estimate").press("Tab");
    await notes.press("Control+End");
    await notes.pressSequentially(" world");
    await fieldSave;
    await page.waitForTimeout(200);
    assert.equal(await page.getByText("changed somewhere else while you were editing").count(), 0, "a field save showed a notes conflict that is not one");
    assert.equal(await state(), "Unsaved notes");
    await done().click();
    await readMode();
    assert.equal((await read(t.id)).body, "\nhello world\n", "the notes typed during the field save were not saved");
  }

  // The same with nothing typed until the reply is in: the text box keeps "hello", without the line breaks of the file,
  // so what is typed next goes on in the same line.
  {
    const t = await open();
    const notes = page.getByLabel("Notes");
    await notes.fill("hello");
    await write(() => notes.press("Control+s"));
    await page.getByLabel("Estimate").fill("30m");
    await write(() => page.getByLabel("Estimate").press("Tab"));
    await eventually(async () => assert.equal(await state(), "Saved"));
    assert.equal(await notes.inputValue(), "hello", "saving another field changed the text of the notes");
    await notes.press("Control+End");
    await notes.pressSequentially(" world");
    await done().click();
    await readMode();
    assert.equal((await read(t.id)).body, "\nhello world\n", "the notes typed after the field save are on another line");
  }

  // V60-11, a failed save: the field keeps the typed text beside the error.
  {
    await open();
    const jira = page.getByLabel("Jira");
    await jira.fill("ABC123");
    assert.equal((await write(() => jira.press("Tab"))).status(), 400);
    await page.getByRole("alert").filter({ hasText: "Jira key" }).waitFor({ state: "visible" });
    await page.waitForTimeout(200);
    assert.equal(await jira.inputValue(), "ABC123", "a failed save emptied the field");
  }

  // V60-12, fields: tabbing through an untouched field after a conflict never writes its old value over a newer one.
  {
    const t = await open();
    const agent = await page.request.patch(`${api}/${t.id}`, { data: { jira: "EXT-1", ifUpdated: t.updated } });
    assert.ok(agent.ok(), "the agent's save");
    await page.getByLabel("Estimate").fill("30m");
    assert.equal((await write(() => page.getByLabel("Estimate").press("Tab"))).status(), 409);
    const jira = page.getByLabel("Jira");
    await eventually(async () => assert.equal(await jira.inputValue(), "EXT-1", "the focused field still shows the old value"));
    await jira.press("Tab");
    await page.waitForTimeout(500);
    assert.equal((await read(t.id)).jira, "EXT-1", "tabbing through the field wrote its old value over the agent's");
    // The edited field says truthfully that it did not save, keeps the edit, and saves it over the other change when left again.
    const estimate = page.getByLabel("Estimate");
    assert.ok(await page.getByRole("alert").filter({ hasText: "Saved elsewhere meanwhile" }).isVisible(), "the conflict on the edited field is not explained");
    assert.equal(await estimate.inputValue(), "30m", "the edited field lost its text");
    await estimate.focus();
    await write(() => estimate.press("Tab"));
    await eventually(async () => assert.equal((await read(t.id)).estimate, "30m", "leaving the field again did not save it"));
  }

  // V60-80, a field whose save failed earlier: Done stays open on it, even after another field saved, until it is put back.
  {
    await open();
    const jira = page.getByLabel("Jira");
    await jira.fill("ABC123");
    assert.equal((await write(() => jira.press("Tab"))).status(), 400);
    const note = page.getByRole("alert").filter({ hasText: "Jira key" });
    await note.waitFor({ state: "visible" });
    await page.getByLabel("Estimate").fill("30m");
    assert.ok((await write(() => page.getByLabel("Estimate").press("Tab"))).ok(), "the Estimate save");
    await done().click();
    await eventually(async () => assert.ok(await jira.evaluate((el) => el === document.activeElement), "Done closed over a field whose save failed"));
    assert.ok(await note.isVisible(), "the failed field lost its error");
    assert.equal(await jira.inputValue(), "ABC123");
    await jira.press("Escape");
    assert.equal(await jira.inputValue(), "");
    await done().click();
    await readMode();
  }

  // V60-11, refocused while its own save is out: the untouched field follows the next saved change and saves nothing.
  {
    const t = await open(1_500);
    const jira = page.getByLabel("Jira");
    await jira.fill("abc-1");
    const jiraSaved = patched(t.id);
    await jira.press("Tab"); // the Jira save is out; Repo has focus
    await page.keyboard.type("acme/x");
    await page.keyboard.press("Shift+Tab"); // Repo's save waits behind Jira's; focus is back in Jira
    await eventually(async () => assert.equal((await read(t.id)).jira, "ABC-1"));
    const agent = await page.request.patch(`${api}/${t.id}`, { data: { jira: "EXT-2", ifUpdated: (await read(t.id)).updated } });
    assert.ok(agent.ok(), "the agent's save");
    await jiraSaved;
    await eventually(async () => assert.equal(await jira.inputValue(), "EXT-2", "the refocused field did not follow the newer value"));
    await jira.press("Tab");
    await page.waitForTimeout(400);
    assert.equal((await read(t.id)).jira, "EXT-2", "leaving the untouched field wrote its old value over the agent's");
  }

  // V60-12, a notes save whose reply was lost (a reload): the draft equals the saved notes, so it is no conflict.
  {
    const t = await open(2_500);
    const notes = page.getByLabel("Notes");
    await notes.fill("alpha");
    await notes.press("Control+s");
    await eventually(async () => assert.equal((await read(t.id)).body, "\nalpha\n"));
    await go(`/tasks?task=${t.id}`);
    await eventually(async () => assert.equal(await state(), "Saved", "notes already saved show as a conflict after a reload"));
    await readMode().catch(() => assert.fail("notes already saved reopened the form after a reload"));
  }

  // V60-12, away and back during a slow notes save (desktop): the draft that already saved is no conflict.
  if (!phone) {
    const t = await open(2_500);
    const notes = page.getByLabel("Notes");
    await notes.fill("alpha");
    await notes.press("Control+s");
    await eventually(async () => assert.equal((await read(t.id)).body, "\nalpha\n"));
    await rows(page).filter({ hasText: "Write the runbook section" }).first().click();
    await rows(page).filter({ hasText: t.title }).first().click();
    await page.locator(DETAIL).last().getByText(t.title).first().waitFor();
    await eventually(async () => assert.equal(await state(), "Saved", "returning to the task shows its saved notes as a conflict"));
  }

  // V60-12, a late reply to a closed editor leaves the stored draft of the editor open now alone.
  if (!phone) {
    const t = await open(2_500);
    await page.getByLabel("Notes").fill("alpha");
    const late = patched(t.id);
    await page.getByLabel("Notes").press("Control+s");
    await eventually(async () => assert.equal((await read(t.id)).body, "\nalpha\n"));
    await rows(page).filter({ hasText: "Write the runbook section" }).first().click();
    await rows(page).filter({ hasText: t.title }).first().click();
    await page.locator(DETAIL).last().getByText(t.title).first().waitFor();
    await eventually(async () => assert.equal(await state(), "Saved"));
    const edit = page.locator(DETAIL).last().getByRole("button", { name: /^Edit$/ });
    if (await edit.isVisible()) await edit.click(); // the draft already saved: the task opens in read mode
    const notes = page.getByLabel("Notes");
    await notes.waitFor();
    await notes.press("Control+End");
    await notes.pressSequentially(" beta");
    await late;
    const key = `dodd.task-draft.${t.id}`;
    await eventually(async () => assert.ok(String(await page.evaluate((k) => localStorage.getItem(k), key)).includes(" beta"), "the closed editor's late reply removed the open editor's draft"));
    await page.waitForTimeout(300);
    assert.ok(String(await page.evaluate((k) => localStorage.getItem(k), key)).includes(" beta"), "the closed editor's late reply removed the open editor's draft");
  }

  // V60-80, a marked field that leaves the form: Waiting on fails to save, the status leaves waiting, and Done still closes.
  {
    const t = await open(0, { status: "waiting" });
    let dropNext = true;
    await page.route(`**/api/tasks/${t.id}`, (route) => {
      if (route.request().method() !== "PATCH" || !dropNext) return route.fallback();
      dropNext = false;
      return route.abort(); // a dropped connection
    });
    const waitingOn = page.getByLabel("Waiting on");
    await waitingOn.fill("the vendor");
    await waitingOn.press("Tab");
    await page.getByRole("alert").filter({ hasText: "Not saved" }).waitFor({ state: "visible" });
    await page.getByRole("button", { name: /^Status:/ }).click();
    await write(() => page.getByRole("option", { name: /^To do/ }).click());
    await waitingOn.waitFor({ state: "detached" });
    await page.getByRole("alert").filter({ hasText: "edit did not save and was dropped" }).waitFor({ state: "visible", timeout: 5_000 }).catch(() => assert.fail("the dropped Waiting on edit was dropped silently"));
    await done().click();
    await readMode().catch(() => assert.fail("Done stays open on a field that is no longer in the form"));
    assert.equal(await page.getByText("edit did not save and was dropped").count(), 0, "the dropped-edit notice outlived the form");
    assert.equal((await read(t.id)).status, "todo");
  }

  // V60-12, notes left by switching tasks during a slow save: once saved, no stored draft is left to show a false conflict.
  if (!phone) {
    const t = await open(2_500);
    await page.getByLabel("Notes").fill("alpha");
    const late = patched(t.id);
    await rows(page).filter({ hasText: "Write the runbook section" }).first().click(); // the blur saves; this editor closes
    await late;
    const key = `dodd.task-draft.${t.id}`;
    await eventually(async () => assert.equal(await page.evaluate((k) => localStorage.getItem(k), key), null, "the saved draft stayed in storage after its editor closed"));
    const now = await read(t.id);
    assert.ok((await page.request.patch(`${api}/${t.id}`, { data: { body: "agent notes", ifUpdated: now.updated } })).ok(), "the agent's save");
    await rows(page).filter({ hasText: t.title }).first().click();
    await page.locator(DETAIL).last().getByText(t.title).first().waitFor();
    await eventually(async () => {
      assert.equal(await page.locator("textarea[aria-label=Notes]").count(), 0, "a leftover draft reopened the form");
      assert.equal(await state(), "Saved");
    });
  }

  // V60-12, a notes conflict whose saved notes are the text sent counts as saved: no error, and one Done closes.
  {
    const t = await open();
    const notes = page.getByLabel("Notes");
    await notes.fill("same text");
    assert.ok((await page.request.patch(`${api}/${t.id}`, { data: { body: "same text", ifUpdated: t.updated } })).ok(), "the other tab's save");
    assert.equal((await write(() => notes.press("Control+s"))).status(), 409);
    await eventually(async () => assert.equal(await state(), "Saved"));
    assert.equal(await page.getByText("not saved yet").count(), 0, "notes that are saved are reported as not saved");
    await done().click();
    await readMode().catch(() => assert.fail("Done did not close after a conflict that saved the same notes"));
  }

  // V60-12, a leftover stored draft equal to the saved notes: the task opens as usual and the draft is dropped.
  {
    const t = await open();
    const key = `dodd.task-draft.${t.id}`;
    await page.evaluate((k) => localStorage.setItem(k, JSON.stringify({ v: 1, text: "start", base: "older notes" })), key);
    await go(`/tasks?task=${t.id}`);
    await eventually(async () => assert.equal(await page.evaluate((k) => localStorage.getItem(k), key), null, "the leftover draft was not dropped"));
    await page.locator(DETAIL).last().getByRole("button", { name: /^Edit$/ }).waitFor({ timeout: 6_000 }).catch(() => assert.fail("a leftover draft equal to the saved notes opened the form"));
  }

  // V60-12, a plain-text draft from v0.60.0 equal to the saved notes: dropped on load, so it never overwrites newer notes.
  {
    const t = await open();
    const key = `dodd.task-draft.${t.id}`;
    await page.evaluate((k) => localStorage.setItem(k, "start"), key);
    await go(`/tasks?task=${t.id}`);
    await page.locator(DETAIL).last().getByRole("button", { name: /^Edit$/ }).waitFor({ timeout: 6_000 });
    await eventually(async () => assert.equal(await page.evaluate((k) => localStorage.getItem(k), key), null, "the old-format draft equal to the saved notes stayed in storage"));
    assert.ok((await page.request.patch(`${api}/${t.id}`, { data: { body: "agent notes", ifUpdated: (await read(t.id)).updated } })).ok(), "the agent's save");
    await go(`/tasks?task=${t.id}`);
    await eventually(async () => {
      assert.equal(await page.locator("textarea[aria-label=Notes]").count(), 0, "the stale draft reopened the form over the agent's notes");
      assert.equal(await state(), "Saved");
    });
    assert.equal((await read(t.id)).body.trim(), "agent notes");
  }

  // V60-80, the same notes queued twice (Ctrl+S, then leaving the task during the slow save): only one save goes out.
  if (!phone) {
    const t = await open(1_500);
    let sent = 0;
    const count = (r) => {
      if (r.method() === "PATCH" && r.url().endsWith(`/api/tasks/${t.id}`)) sent++;
    };
    page.on("request", count);
    const notes = page.getByLabel("Notes");
    await notes.fill("alpha");
    const first = patched(t.id);
    await notes.press("Control+s");
    await rows(page).filter({ hasText: "Write the runbook section" }).first().click(); // the blur queues the same notes again
    await first;
    await page.waitForTimeout(2_000); // a second save would have gone out by now
    page.off("request", count);
    assert.equal(sent, 1, "notes that were already saved were saved again");
    // Reopened, the task edits and closes with one Done.
    await rows(page).filter({ hasText: t.title }).first().click();
    await page.locator(DETAIL).last().getByText(t.title).first().waitFor();
    await page.locator(DETAIL).last().getByRole("button", { name: /^Edit$/ }).click();
    await page.getByLabel("Estimate").fill("1h");
    await done().click();
    await readMode().catch(() => assert.fail("Done needed a second press after the duplicate save"));
    assert.equal((await read(t.id)).estimate, "1h");
  }

  // V60-80, a batch: when one save of those Done waits for fails, the editor stays open with its error.
  {
    await open(800);
    const jira = page.getByLabel("Jira");
    await jira.fill("ABC123");
    await jira.press("Tab");
    await page.keyboard.type("acme/app");
    await done().click();
    await eventually(async () => assert.ok(await jira.evaluate((el) => el === document.activeElement), "Done closed although a save it waited for failed"));
    assert.ok(await done().isVisible(), "Done closed although a save it waited for failed");
    assert.equal(await jira.inputValue(), "ABC123");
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
    await eventually(async () => assert.ok(await page.getByLabel("Title").evaluate((el) => el === document.activeElement), "Put back dropped focus to the page"));
    await done().click();
    await readMode();
    assert.equal((await read(t.id)).title, t.title);
  }
});
