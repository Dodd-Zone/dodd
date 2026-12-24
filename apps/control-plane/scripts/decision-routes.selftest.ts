// @selftest react-server
import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadSqlite } from "@dodd/core-lib/scheduler-lease";
import { answerDecision, answerPreconditionOf, askDecision, claimAnswer, getDecision, openTaskStore } from "@dodd/tasks";

async function main() {
  const root = fs.mkdtempSync(join(tmpdir(), "dodd-decision-routes-"));
  process.env.DODD_HOME = root;
  const stateDir = join(root, ".dodd");
  const rename = fs.renameSync;
  try {
    const { POST: answer } = await import("../app/api/decisions/[id]/answer/route");
    const { POST: withdraw } = await import("../app/api/decisions/[id]/withdraw/route");
    const { POST: ask } = await import("../app/api/decisions/route");
    const store = openTaskStore({ stateDir, contentDir: join(root, "content") });
    const task = store.create({ title: "Route handoff" }, "Original route notes");
    const q = askDecision(stateDir, { question: "Ready to ship?", options: ["yes", "no"], asked_by: { kind: "task", ref: task.id }, allow_other: false });
    const request = (route: typeof answer, body: unknown = { choice: "yes" }, id = q.id) => route(
      new Request(`http://localhost:38472/api/decisions/${id}`, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
      { params: Promise.resolve({ id }) },
    );
    // Opening/holding the actual backing database exercises the real thrown
    // SQLite acquisition error, not a fabricated route error object.
    const sqlite = loadSqlite()!;
    fs.mkdirSync(join(stateDir, "run"), { recursive: true });
    for (const route of [answer, withdraw]) {
      const before = getDecision(stateDir, q.id);
      const db = new sqlite.DatabaseSync(join(stateDir, "run", "decision-writes.sqlite"));
      try {
        db.exec("BEGIN IMMEDIATE");
        const response = await request(route);
        assert.equal(response.status, 409);
        assert.deepEqual(await response.json(), { error: "Another decision write is in progress; try again." });
        assert.deepEqual(getDecision(stateDir, q.id), before);
      } finally { db.close(); }
      assert.equal((await request(route)).status, 200);
      assert.ok(getDecision(stateDir, q.id)!.delivered_at);
    }
    assert.match(store.get(task.id)!.body, /-> yes/);
    const beforeTaskBusy = store.get(task.id)!.body;
    const taskLock = new sqlite.DatabaseSync(join(stateDir, "run", "task-writes.sqlite"));
    try {
      taskLock.exec("BEGIN IMMEDIATE");
      const response = await request(answer, { choice: "no", note: "retry task note" });
      assert.equal(response.status, 409);
      assert.deepEqual(await response.json(), { error: "Another task write is in progress; try again." });
      assert.equal(getDecision(stateDir, q.id)!.delivered_at, undefined);
      assert.equal(store.get(task.id)!.body, beforeTaskBusy);
    } finally { taskLock.close(); }
    assert.equal((await request(answer, { choice: "no", note: "retry task note" })).status, 200);
    assert.match(store.get(task.id)!.body, /-> no \(retry task note\)/);
    assert.equal((await request(answer, { choice: "invalid" })).status, 400);
    assert.equal((await request(answer, { choice: "yes" }, "Q-000000")).status, 404);
    assert.equal((await request(withdraw, {}, "Q-000000")).status, 404);
    const session = askDecision(stateDir, { question: "Claim API only?", options: ["yes", "no"], asked_by: { kind: "session", ref: "fixture" } });
    const numbered = claimAnswer(stateDir, session.id, { expected: answerPreconditionOf(session), requestId: "route-r1-request", choice: "yes" });
    for (const route of [answer, withdraw]) {
      const response = await request(route, { choice: "no" }, session.id);
      assert.equal(response.status, 409);
      assert.deepEqual((await response.json()).current, numbered);
      assert.deepEqual(getDecision(stateDir, session.id), numbered);
    }
    const asked = async (ref: string) => (await (await ask(new Request("http://localhost:38472/api/decisions", { method: "POST", body: JSON.stringify({ question: "Bound?", options: ["yes", "no"], asked_by: { kind: "task", ref } }), headers: { "content-type": "application/json" } }))).json()) as { id: string; task_id?: string | null };
    assert.equal((await asked(task.id)).task_id, task.id);
    assert.equal((await asked("ZZZ-404")).task_id, null);
    {
      // The legacy answer path (an older browser tab posting only { choice }) honours
      // the ask-time binding: an unrelated task that later takes the ref gets nothing.
      const unbound = await asked("T-0099");
      assert.equal(unbound.task_id, null);
      let later = store.create({ title: "Unrelated filler" });
      while (later.id !== "T-0099" && Number(later.id.slice(2)) < 99) later = store.create({ title: "Unrelated filler" });
      assert.equal(later.id, "T-0099");
      const legacy = await request(answer, { choice: "yes" }, (unbound as { id: string }).id);
      assert.equal(legacy.status, 200);
      assert.equal(store.get(later.id)!.body.trim(), "");
      assert.equal(getDecision(stateDir, (unbound as { id: string }).id)!.delivered_at, undefined);
      // A bound task whose key changed still gets its answer on the legacy path.
      store.addProject({ key: "OLD", name: "Old" });
      store.addProject({ key: "NEXT", name: "Next" });
      const keyed = store.create({ title: "Keyed", project: "OLD" });
      const byKey = await asked(keyed.key!);
      store.update(keyed.id, { project: "NEXT" }, store.get(keyed.id)!.updated);
      assert.equal((await request(answer, { choice: "no" }, (byKey as { id: string }).id)).status, 200);
      assert.match(store.get(keyed.id)!.body, /-> no/);
      assert.ok(getDecision(stateDir, (byKey as { id: string }).id)!.delivered_at);
    }
    {
      // An older Dodd's question (no task_id) answered with only { choice }: never to a task created after it.
      const older = askDecision(stateDir, { question: "Older?", options: ["yes", "no"], asked_by: { kind: "task", ref: "T-0200" } });
      let made = store.create({ title: "Unrelated filler" });
      while (Number(made.id.slice(2)) < 200) made = store.create({ title: "Unrelated filler" });
      assert.equal(made.id, "T-0200");
      assert.equal((await request(answer, { choice: "yes" }, older.id)).status, 200);
      assert.equal(store.get(made.id)!.body.trim(), "");
      assert.equal(getDecision(stateDir, older.id)!.delivered_at, undefined);
      // A raw filesystem error while publishing a claim is mapped, without its path.
      const { decisionErrorResponse } = await import("../lib/decision-claims");
      const raw = decisionErrorResponse(Object.assign(new Error(`EACCES: permission denied, open '${stateDir}'`), { code: "EACCES", syscall: "open" }))!;
      assert.equal(raw.status, 500);
      const text = JSON.stringify(await raw.json());
      assert.ok(text.includes('"code":"filesystem"') && !text.includes(root));
    }
    {
      // The list names a question whose file can't be read: missing is not damaged, and not allowed is neither.
      const { GET } = await import("../app/api/decisions/route");
      const listed = async (query = "") => (await (await GET(new Request(`http://localhost:38472/api/decisions${query}`))).json()) as { decisions: { id: string }[]; not_read?: { id: string; reason: string }[] };
      const folder = join(stateDir, "decisions");
      assert.ok(!("not_read" in (await listed())), "nothing is unread, so nothing is said");
      fs.writeFileSync(join(folder, "Q-damaged1.json"), "{");
      for (const query of ["", "?all=1"]) assert.deepEqual((await listed(query)).not_read, [{ id: "Q-damaged1", reason: "its file can't be read" }], `damaged ${query}`);
      fs.rmSync(join(folder, "Q-damaged1.json"));
      const held = askDecision(stateDir, { question: "Shut?", options: ["yes", "no"], asked_by: { kind: "session", ref: "fixture" } });
      /** `fn` while the file or folder may not be opened. Where that can't be arranged (root, Windows), nothing is checked. */
      const shut = async (file: string, fn: () => Promise<void>) => {
        const mode = fs.statSync(file).mode;
        fs.chmodSync(file, 0);
        try {
          let open = true;
          try { if (fs.statSync(file).isDirectory()) fs.readdirSync(file); else fs.readFileSync(file); } catch { open = false; }
          if (!open) await fn();
        } finally {
          fs.chmodSync(file, mode);
        }
      };
      await shut(join(folder, `${held.id}.json`), async () => {
        const got = await listed();
        assert.deepEqual([got.not_read?.map((q) => q.id), got.decisions.some((d) => d.id === held.id)], [[held.id], false], "not allowed");
      });
      await shut(folder, async () => {
        await assert.rejects(() => listed(), "a folder that may not be read is not an empty list");
      });
    }
    {
      // "me" is stored only for a click in the dashboard, and the history shows it only when it is stored.
      const { questionRow } = await import("../lib/review-history");
      const PAGE = { host: "localhost:38472", origin: "http://localhost:38472", "sec-fetch-site": "same-origin" };
      const send = async (route: typeof answer, id: string, body: unknown, from: Record<string, string> = {}) => {
        const r = await route(new Request(`http://localhost:38472/api/decisions/${id}`, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", ...from } }), { params: Promise.resolve({ id }) });
        assert.equal(r.status, 200, await r.clone().text());
      };
      const open = () => askDecision(stateDir, { question: "Who decided?", options: ["yes", "no"], asked_by: { kind: "task", ref: task.id } });
      const claim = (expected = "unanswered") => ({ expected, request_id: `who-${Math.random().toString(36).slice(2, 12)}` });
      /** [what the file holds, what the history shows] */
      const who = (id: string) => {
        const file = JSON.parse(fs.readFileSync(join(stateDir, "decisions", `${id}.json`), "utf8")) as { answer: { decidedBy?: string } };
        return [file.answer.decidedBy ?? null, questionRow(getDecision(stateDir, id)!, { project: null, task: null })!.decidedBy];
      };
      const got: Record<string, unknown> = {}, want: Record<string, unknown> = {};
      for (const numbered of [true, false]) {
        for (const [name, route, body] of [["answer", answer, { choice: "yes" }], ["withdrawal", withdraw, { reason: "moved on" }]] as const) {
          for (const [sender, from, by] of [["click", PAGE, "me"], ["no Origin", {}, null]] as const) {
            const id = open().id, key = `${numbered ? "numbered" : "plain"} ${name}, ${sender}`;
            await send(route, id, { ...body, ...(numbered ? claim() : {}) }, from);
            got[key] = who(id);
            want[key] = [by, by];
          }
        }
        // A later answer from elsewhere doesn't keep the name of the click before it.
        const id = open().id, key = `${numbered ? "numbered" : "plain"} click, then another answer without Origin`;
        await send(answer, id, { choice: "yes", ...(numbered ? claim() : {}) }, PAGE);
        await send(answer, id, { choice: "no", ...(numbered ? claim(answerPreconditionOf(getDecision(stateDir, id)!)) : {}) });
        got[key] = who(id);
        want[key] = [null, null];
      }
      // Stored as before this change: it opens, and no name is guessed.
      const oldNumbered = open().id, oldPlain = open().id;
      claimAnswer(stateDir, oldNumbered, { expected: "unanswered", requestId: "old-numbered-1", choice: "yes" }, { resolveTask: () => task.id });
      answerDecision(stateDir, oldPlain, "yes");
      got["old numbered answer"] = who(oldNumbered);
      got["old plain answer"] = who(oldPlain);
      want["old numbered answer"] = want["old plain answer"] = [null, null];
      assert.deepEqual(got, want);
      // A claim's format is closed to 0.65.0: one more field there would read as damaged.
      for (const e of fs.readdirSync(join(stateDir, "decisions"), { recursive: true, withFileTypes: true })) {
        if (e.isFile() && /^\d+$/.test(e.name)) assert.ok(!fs.readFileSync(join(e.parentPath, e.name), "utf8").includes("decidedBy"), e.name);
      }
    }
    const failure = Object.assign(new Error("fixture unrelated write failure"), { errcode: 5 });
    fs.renameSync = () => { throw failure; };
    syncBuiltinESMExports();
    for (const route of [answer, withdraw]) await assert.rejects(() => request(route), error => error === failure);
    console.log("PASS ask-time task binding, actual answer/withdraw contention JSON, unchanged store, retry, validation/not-found and unrelated failures");
  } finally {
    fs.renameSync = rename;
    syncBuiltinESMExports();
    fs.rmSync(root, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
