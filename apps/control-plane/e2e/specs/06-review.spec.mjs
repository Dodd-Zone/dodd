// Case 6, review: the decisions waiting for the owner, in the shared write workspace. A knowledge update, a change of a skill and a
// new lesson are each approved only after their box is ticked, reached from the address of the page each of them had before. Each write
// survives a reload; each viewport works on its own entities, because a decision is final. What the queue does besides: 38-review-list.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { expectPersisted, expectTargets } from "../lib/assertions.mjs";
import { links, rows } from "../lib/list-page.mjs";
import { eventually } from "../lib/page.mjs";
import { heading, panel, query, settled } from "../lib/record.mjs";
import { flow } from "../lib/spec.mjs";

const KNOWLEDGE = { phone: "Record the cold start lesson", desktop: "Add the on-call check that the October review asked for" };
const ACTIVATION = { phone: "claude/brand-new", desktop: "claude/skill-1" };
const LESSON = { phone: "brand-new-lesson", desktop: "refresh-pr-description" };
const waiting = async (page, base) => (await (await page.request.get(`${base}/api/review/queue`)).json()).items;
/** The list is there, and the row isn't. */
const gone = (page, words) => eventually(async () => {
  assert.ok(await rows(page).count() > 0, "the list has no rows");
  assert.equal(await rows(page).filter({ hasText: words }).count(), 0, `“${words}” is still waiting for review`);
});
/** The old address led to this item of the list, open beside it. */
const landed = async (page, id) => {
  await page.waitForURL((u) => u.pathname === "/review" && u.searchParams.get("item") === id);
  await heading(page).waitFor();
};
/** Decides the open item with this button, which stays shut until the box is ticked. */
async function approve(page, name, { write, phone }) {
  const decision = panel(page).getByRole("group", { name: "Decision" });
  const button = decision.getByRole("button", { name });
  await button.waitFor(); // the bar comes after the heading, and refuses a press in its first half second
  await settled(page);
  assert.equal(await button.getAttribute("aria-disabled"), "true", "it is open before the box is ticked");
  if (phone) await expectTargets(page, { scope: ".dodd-panel" });
  await decision.getByRole("checkbox", { name: "I reviewed this revision" }).check();
  await eventually(async () => assert.notEqual(await button.getAttribute("aria-disabled"), "true", "it stays shut after the box is ticked"));
  await write(() => button.click());
}

flow("review.knowledge", { server: "rw", parallel: true }, async ({ page, base, kind, phone, go, write }) => {
  const { id } = (await waiting(page, base)).find((i) => i.title.includes(KNOWLEDGE[kind]));
  const [, project, proposalId] = /^update:([^/]+)\/(.+)$/.exec(id);
  await go(`/review/updates?${new URLSearchParams({ project, proposalId })}`);
  await landed(page, id);
  await approve(page, /^Apply$/, { write, phone });
  await expectPersisted(page, async () => {}, async () => {
    await go("/review");
    await gone(page, KNOWLEDGE[kind]);
  });
});

flow("review.activation", { server: "rw", parallel: true }, async ({ page, kind, phone, go, write }) => {
  await go(`/review/activation?${new URLSearchParams({ group: `skill:${ACTIVATION[kind]}` })}`);
  await landed(page, `activation:skill:${ACTIVATION[kind]}`);
  await approve(page, /^Approve/, { write, phone });
  await expectPersisted(page, async () => {}, async () => {
    await go("/review");
    await gone(page, `Skill ${ACTIVATION[kind]}?`);
  });
});

// A group can wait twice: its working files changed after a restore of it was requested. The list has an item for each, and every form
// of an old address (?group=<key>|<state>, and the older ?group=<key>&state=<state>) opens the one it names. Desktop only: one group, set up once.
flow("review.activation-twice", { server: "rw" }, async ({ page, phone, go, write }) => {
  if (phone) return;
  const ws = process.env.E2E_RW_WS;
  assert.ok(ws, "E2E_RW_WS names the write workspace");
  const group = "skill:claude/skill-5", ids = { change: `activation:${group}`, restore: `activation:${group}|restore` };
  const file = path.join(ws, ".claude", "skills", "skill-5", "SKILL.md");
  const old = (params) => `/review/activation?${new URLSearchParams(params)}`;
  // Revision 2, approved by the owner's click, so revision 1 is a kept earlier revision.
  fs.appendFileSync(file, "\nRevision two of this skill.\n");
  await go(old({ group: `${group}|change` }));
  await landed(page, ids.change);
  await approve(page, /^Approve/, { write, phone });
  // The restore request (what `activation.mjs request-restore` writes; no page makes one), then another edit.
  const { requestRestore } = await import("@dodd/activation");
  requestRestore(ws, { group, toRevision: 1 });
  fs.appendFileSync(file, "\nRevision three, not approved.\n");

  await go("/review?kind=activation");
  await eventually(async () => {
    const listed = await links(page).evaluateAll((as) => as.map((a) => new URL(a.href).searchParams.get("item")));
    assert.ok(Object.values(ids).every((id) => listed.includes(id)), `the queue has both: ${listed.join(" ")}`);
  });
  for (const [state, id] of Object.entries(ids)) {
    for (const params of [{ group: `${group}|${state}` }, { group, state }]) {
      await go(old(params));
      await landed(page, id);
      await panel(page).getByRole("group", { name: "Decision" }).getByRole("button", { name: /^Approve/ }).waitFor();
      assert.equal(await rows(page).locator("xpath=self::*[@data-selected]").count(), 1, `one row is marked for ${id}`);
    }
  }
});

flow("review.lessons", { server: "rw" }, async ({ page, base, kind, phone, go, write }) => {
  const id = LESSON[kind];
  const count = async () => (await waiting(page, base)).filter((i) => i.kind === "lesson").length;
  // Lesson approval moved from the Library to Review (Q84): the old Pending address leads to the lessons that wait.
  await go("/library/lessons?tab=pending");
  await page.waitForURL((u) => u.pathname === "/review");
  assert.equal(query(page).get("kind"), "lesson");
  await rows(page).filter({ hasText: id }).first().waitFor();
  await go(`/review/lessons?lesson=${id}`);
  await landed(page, `lesson:${id}`);
  const before = await count();
  await approve(page, /^Approve/, { write, phone });
  await expectPersisted(page, async () => {}, async () => {
    const after = await count();
    assert.equal(after, before - 1, `${after} lesson changes wait, expected ${before - 1}`);
    await go("/review?kind=lesson");
    await eventually(async () => assert.equal(await rows(page).filter({ hasText: id }).count(), 0, "it still waits"));
  });
  if (id === "brand-new-lesson") {
    await go(`/library/lessons?lesson=${id}`);
    await page.locator(".dodd-panel").getByText("Never used").waitFor();
  }
});
