// What the task panel and the board send, and what they keep when the server refuses: saves with the
// revision they started from, a conflict, the delete, a board move and a comment. The hooks are read
// through a server render, so their refs and callbacks are real; effects and re-renders do not run.
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { useEditMode } from "@/components/tasks/panel/use-edit-mode";
import { useBoardMove } from "@/components/tasks/writes/use-board-move";
import { useFieldEdits } from "@/components/tasks/writes/use-field-edits";
import { useTaskComments } from "@/components/tasks/writes/use-task-comments";
import { useTaskNotes } from "@/components/tasks/writes/use-task-notes";
import { useTaskRecord } from "@/components/tasks/writes/use-task-record";
import { useTaskSaves } from "@/components/tasks/writes/use-task-saves";
import type { Task } from "@/lib/tasks-client";
import { useTyped } from "@/lib/typed-text";

const kept = new Map<string, string>();
globalThis.localStorage = {
  getItem: (k: string) => kept.get(k) ?? null,
  setItem: (k: string, v: string) => void kept.set(k, v),
  removeItem: (k: string) => void kept.delete(k),
} as Storage;

type Sent = { method: string; url: string; body: Record<string, unknown> | null };
const sent: Sent[] = [];
/** Each request takes the next reply. */
const replies: { status?: number; body: unknown }[] = [];
globalThis.fetch = (async (url: string, init: RequestInit) => {
  sent.push({ method: init.method!, url, body: init.body ? JSON.parse(init.body as string) : null });
  const reply = replies.shift();
  assert.ok(reply, `unexpected ${init.method} ${url}`);
  return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200 });
}) as typeof fetch;

/** The hook's result after one server render. `during` runs in the render, so it may set state. */
function mount<T>(useHook: () => T, during?: (result: T) => void): T {
  let result!: T;
  renderToStaticMarkup(
    createElement(function Harness() {
      result = useHook();
      during?.(result);
      return null;
    }),
  );
  return result;
}

const task = (over: Partial<Task> = {}) => ({ id: "T-0001", title: "Mine", status: "todo", owner: "me", body: "First.\n", updated: "r1", ...over }) as Task;

function panel() {
  kept.clear();
  sent.length = 0;
  const calls = { changed: 0, closed: 0 };
  const hooks = mount(() => {
    const notes = useTaskNotes("T-0001", task());
    const edit = useEditMode(notes.dirty);
    const record = useTaskRecord("T-0001", task(), notes, edit);
    const saves = useTaskSaves({ id: "T-0001", notes, record, onChanged: () => void calls.changed++, onClose: () => void calls.closed++ });
    const fields = useFieldEdits(saves);
    return { notes, record, saves, fields };
  });
  return { ...hooks, calls };
}

async function main() {
  {
    // Two quick saves run one after another, the second from the revision the first returned.
    const { saves, calls } = panel();
    replies.push({ body: task({ status: "doing", updated: "r2" }) }, { body: task({ owner: "ai", updated: "r3" }) });
    const both = await Promise.all([saves.save({ status: "doing" }), saves.save({ owner: "ai" })]);
    assert.deepEqual(both, [true, true]);
    assert.deepEqual(sent.map((s) => [s.method, s.url, s.body]), [
      ["PATCH", "/api/tasks/T-0001", { status: "doing", ifUpdated: "r1" }],
      ["PATCH", "/api/tasks/T-0001", { owner: "ai", ifUpdated: "r2" }],
    ]);
    assert.equal(calls.changed, 2);
  }
  {
    // A conflict on a field: not saved, the saved version adopted, the reason beside the field.
    const { saves, fields, record, calls } = panel();
    replies.push({ status: 409, body: { error: "stale", current: task({ title: "Theirs", updated: "r2" }) } });
    assert.equal(await fields.commitField("title", "Title", { title: "Typed" }), false);
    assert.equal(record.taskRef.current?.updated, "r2");
    assert.match(fields.unsavedRef.current.title, /Your edit to Title is not saved yet/);
    assert.match(saves.lastFailure.current, /Saved elsewhere meanwhile/);
    assert.deepEqual([saves.failures.current, calls.changed], [1, 0]);
    // Leaving the field again saves it over that change, and the mark goes.
    replies.push({ body: task({ title: "Typed", updated: "r3" }) });
    assert.equal(await fields.commitField("title", "Title", { title: "Typed" }), true);
    assert.equal(sent[1].body?.ifUpdated, "r2");
    assert.deepEqual(fields.unsavedRef.current, {});
  }
  {
    // A conflict on the notes keeps the draft, and nothing more is sent until the user picks a side.
    const { notes, saves } = panel();
    notes.setNotes("Typed here.\n");
    replies.push({ status: 409, body: { error: "stale", current: task({ body: "Theirs.\n", updated: "r2" }) } });
    assert.equal(await saves.saveBody(), false);
    assert.equal(await saves.saveBody(), false);
    assert.equal(sent.length, 1);
    assert.equal(notes.bodyRef.current, "Typed here.\n");
    assert.match(kept.get("dodd.task-draft.T-0001")!, /Typed here/);
    // Keep mine: over the newer saved notes, from their revision.
    replies.push({ body: task({ body: "Typed here.\n", updated: "r3" }) });
    saves.keepMine();
    await saves.queue.current;
    assert.deepEqual(sent[1].body, { body: "Typed here.\n", ifUpdated: "r2" });
    assert.equal(kept.size, 0, "a saved draft is dropped");
  }
  {
    // Take theirs: the draft goes, nothing is sent.
    const { notes, saves } = panel();
    notes.setNotes("Typed here.\n");
    replies.push({ status: 409, body: { error: "stale", current: task({ body: "Theirs.\n", updated: "r2" }) } });
    await saves.saveBody();
    saves.takeTheirs();
    assert.equal(notes.bodyRef.current, "Theirs.\n");
    assert.equal(kept.size, 0);
    assert.equal(sent.length, 1);
  }
  {
    // A conflict whose saved notes are the ones sent (a lost reply) is a save.
    const { notes, saves, calls } = panel();
    notes.setNotes("Typed here.\n");
    replies.push({ status: 409, body: { error: "stale", current: task({ body: "Typed here.\n", updated: "r2" }) } });
    assert.equal(await saves.saveBody(), true);
    assert.deepEqual([calls.changed, saves.failures.current, kept.size], [1, 0, 0]);
  }
  {
    // Another field's save answers with the notes as the file has them: the text box keeps what was typed, without the file's line breaks.
    const { notes, saves } = panel();
    notes.setNotes("Typed here.");
    replies.push({ body: task({ body: "Typed here.", updated: "r2" }) }, { body: task({ body: "\nTyped here.\n", updated: "r3" }) });
    await saves.saveBody();
    await saves.save({ estimate: "30m" });
    assert.deepEqual([notes.bodyRef.current, notes.baseRef.current, kept.size], ["Typed here.", "\nTyped here.\n", 0]);
    // Notes that somebody else changed still come in.
    replies.push({ body: task({ body: "\nTheirs.\n", updated: "r4" }) });
    await saves.save({ estimate: "45m" });
    assert.equal(notes.bodyRef.current, "\nTheirs.\n");
  }
  {
    // Delete: the task goes to the trash, its draft with it; a refusal keeps both.
    const { notes, saves, calls } = panel();
    notes.setNotes("Typed here.\n");
    replies.push({ status: 500, body: { error: "no" } });
    await saves.remove("T-0001");
    assert.deepEqual([calls.closed, kept.size], [0, 1]);
    replies.push({ body: { deleted: "T-0001" } });
    await saves.remove("T-0001");
    assert.deepEqual(sent.map((s) => s.method), ["DELETE", "DELETE"]);
    assert.deepEqual([calls.changed, calls.closed, kept.size], [1, 1, 0]);
  }
  {
    // A card dropped elsewhere: status and lane in one patch with the card's revision; dropped where it was, nothing.
    sent.length = 0;
    let changed = 0;
    const card = task({ priority: "p1" });
    const lanes = [
      { id: "p1", label: "P1", tasks: [card] },
      { id: "p2", label: "P2", tasks: [] },
    ];
    const { move } = mount(() => useBoardMove({ tasks: [card], group: "priority", lanes, onChanged: () => void changed++ }));
    await move("T-0001", "todo", "p1");
    assert.equal(sent.length, 0);
    replies.push({ body: card }, { status: 409, body: { error: "stale", current: card } });
    await move("T-0001", "doing", "p2");
    assert.deepEqual(sent[0].body, { status: "doing", priority: "p2", ifUpdated: "r1" });
    await move("T-0001", "doing", "p1");
    assert.equal(changed, 2, "a refused move reloads the board too");
  }
  {
    // A comment goes out trimmed; an empty one does not go out.
    sent.length = 0;
    await mount(() => useTaskComments("T-0001")).send();
    assert.equal(sent.length, 0);
    // What is typed is kept in the browser, and a server render never draws that: so the test hands over what the field would show.
    const key = "dodd.typed:comment:T-0001";
    const typed = () => JSON.parse(kept.get(key) ?? "null");
    const comments = mount(() => useTaskComments("T-0001"));
    comments.setText("  Hello.  ");
    assert.equal(typed(), "  Hello.  ");
    // Refused: the text is still there.
    replies.push({ status: 500, body: { error: "no" } });
    await comments.send("  Hello.  ");
    assert.equal(typed(), "  Hello.  ");
    replies.push({ body: { id: "c1", text: "Hello.", at: "2027-01-01T00:00:00Z", author: { kind: "me" } } });
    await comments.send("  Hello.  ");
    const post = ["POST", "/api/tasks/T-0001/comments", { text: "Hello." }];
    assert.deepEqual(sent.map((s) => [s.method, s.url, s.body]), [post, post]);
    assert.equal(typed(), null, "sent, so nothing is kept");
    // What is typed while a comment is on its way is another comment.
    replies.push({ body: { id: "c2", text: "One.", at: "2027-01-01T00:00:00Z", author: { kind: "me" } } });
    comments.setText("One.");
    const out = comments.send("One.");
    comments.setText("One. Two.");
    await out;
    assert.equal(typed(), "One. Two.");
  }
  {
    // A kept form with other fields, or none: what doesn't fit is as if nothing was typed. A field that starts as null takes text.
    const nothing = { text: "", title: null as string | null };
    const form = (stored: string) => {
      kept.set("dodd.typed:form", stored);
      let now = nothing;
      mount(() => useTyped("form", nothing))[1]((is) => (now = is));
      return now;
    };
    assert.deepEqual(form('{"text":"Mine","title":"Yours"}'), { text: "Mine", title: "Yours" });
    assert.deepEqual(form('{"text":"Mine","title":null}'), { text: "Mine", title: null });
    assert.deepEqual(form('{"text":7,"title":["x"],"old":"field"}'), nothing);
    assert.deepEqual(form('{"title":"Yours"}'), { text: "", title: "Yours" });
    for (const stored of ["null", '"text"', "7", "[]", "{", ""]) assert.deepEqual(form(stored), nothing, stored);
  }
  assert.equal(replies.length, 0);
  console.log("task-panel-writes selftest passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
