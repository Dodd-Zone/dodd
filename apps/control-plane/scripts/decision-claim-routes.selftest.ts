// @selftest react-server, slow
// Numbered answers through the actual dashboard routes: preconditions, retries,
// supersession, withdrawal, failed delivery and readers in other processes
// delivering at the same time (what MCP decision_list / dodd_brief run).
import assert from "node:assert/strict";
import fs from "node:fs";
import { spawn } from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
// The same module instance @dodd/tasks uses (one real path), for its test seam.
import { deliveryHooks } from "../../../packages/tasks/src/task-delivery.ts";
import { answerPreconditionOf, askDecision, claimAnswer, deliverPendingTaskAnswers, getDecision, listComments, openTaskStore, taskResolver, type Decision } from "@dodd/tasks";

const [, , mode, childState, childContent, until, holdSignal] = process.argv;
if (mode === "reader") {
  // An MCP-style reader in another process, delivering whatever is pending. The
  // first one to deliver holds the decision lock for 1.5 s (longer than the
  // lock's 500 ms wait) and says so, so the route's next request must contend.
  if (holdSignal) {
    let held = false;
    deliveryHooks.beforePublish = () => {
      if (held) return;
      held = true;
      try { fs.writeFileSync(holdSignal, "", { flag: "wx" }); } catch { return; }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500);
    };
  }
  while (Date.now() < Number(until)) deliverPendingTaskAnswers({ stateDir: childState, contentDir: childContent });
} else {
  main().catch((error) => { console.error(error); process.exitCode = 1; });
}

async function main() {
  const root = fs.mkdtempSync(join(tmpdir(), "dodd-claim-routes-"));
  process.env.DODD_HOME = root;
  const stateDir = join(root, ".dodd"), contentDir = join(root, "content");
  const link = fs.linkSync;
  try {
    const { POST: answer } = await import("../app/api/decisions/[id]/answer/route");
    const { POST: withdraw } = await import("../app/api/decisions/[id]/withdraw/route");
    const store = openTaskStore({ stateDir, contentDir });
    const task = store.create({ title: "Route delivery" }, "Original notes");
    const ask = (kind: "task" | "job" = "task", ref: string = task.id) => askDecision(stateDir, { question: "Ready to ship?", options: ["yes", "no"], asked_by: { kind, ref } }, { resolveTask: taskResolver(store) });
    const post = async (route: typeof answer, id: string, body: unknown) => {
      const res = await route(new Request(`http://localhost/api/decisions/${id}`, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }), { params: Promise.resolve({ id }) });
      return { status: res.status, json: await res.json() as Decision & { delivery?: { status: string }; current?: Decision } };
    };
    const records = (id: string) => listComments(contentDir, task.id).filter((c) => c.decision?.id === id);

    const q = ask();
    const click = { choice: "yes", expected: "unanswered", request_id: "click-0001" };
    const first = await post(answer, q.id, click);
    assert.equal(first.status, 200);
    assert.equal(first.json.answer?.rev, 1);
    assert.equal(first.json.delivery?.status, "written");
    assert.equal(records(q.id).length, 1);
    assert.equal(store.get(task.id)!.body.trim(), "Original notes", "a numbered answer is a comment record, not a notes append");
    const retry = await post(answer, q.id, click);
    assert.equal(retry.status, 200);
    assert.equal(retry.json.answer?.claim_digest, first.json.answer?.claim_digest);
    assert.equal(retry.json.delivery?.status, "delivered");
    assert.equal(records(q.id).length, 1, "a retried click delivers nothing twice");
    assert.equal((await post(answer, q.id, { ...click, choice: "no" })).status, 409, "same click, different answer");
    const stale = await post(answer, q.id, { ...click, request_id: "click-0002" });
    assert.equal(stale.status, 409);
    assert.equal(stale.json.current?.answer?.rev, 1);
    const r2 = await post(answer, q.id, { choice: "no", expected: answerPreconditionOf(first.json), request_id: "click-0003" });
    assert.equal(r2.json.answer?.rev, 2);
    assert.equal((await post(answer, q.id, click)).status, 409, "a superseded retry never overwrites r2");
    assert.equal(getDecision(stateDir, q.id)!.answer?.choice, "no");
    assert.deepEqual(records(q.id).map((c) => c.decision?.rev), [1, 2]);
    assert.equal((await post(withdraw, q.id, { expected: answerPreconditionOf(first.json), request_id: "click-0004" })).status, 409);
    assert.equal((await post(withdraw, q.id, { expected: answerPreconditionOf(r2.json), request_id: "click-0005", reason: "moved on" })).status, 200);
    assert.ok(getDecision(stateDir, q.id)!.withdrawn);
    assert.deepEqual(records(q.id).map((c) => c.text.split(":")[0]), [`Answered ${q.id}`, `Answered ${q.id}`, `Withdrew ${q.id}`], "the task that had the answer is told it was withdrawn");
    assert.ok(!fs.existsSync(join(stateDir, "decisions", ".pending-task-delivery", q.id)), "the withdraw route settles its own hint");
    assert.equal((await post(answer, q.id, { choice: "yes", expected: answerPreconditionOf(r2.json), request_id: "click-0006" })).status, 409, "a stale answer cannot revive a withdrawn question");
    assert.equal((await post(answer, q.id, { choice: "yes", expected: "unanswered" })).status, 400);
    console.log("PASS route claims: delivery record, exact retry, changed retry, stale and superseded answers, withdrawal");

    {
      // The Needs you row's buttons carry the state the row showed and one request id.
      const { buildAttention } = await import("../lib/data/attention");
      const row = ask();
      const item = buildAttention({ jobs: [], reports: [], inbound: null, ci: null, rules: [], decisions: [row] }).find((x) => x.id === `question:${row.id}`)!;
      const [yes, no] = item.actions!;
      const dismiss = item.actions!.find((a) => a.label === "Dismiss")!;
      const press = (a: typeof yes) => post(a.post!.url.endsWith("/withdraw") ? withdraw : answer, row.id, a.post!.body);
      const pressed = await press(yes);
      assert.equal(pressed.status, 200);
      assert.equal(pressed.json.delivery?.status, "written");
      assert.equal((await press(yes)).json.answer?.claim_digest, pressed.json.answer?.claim_digest, "a double click is an exact retry");
      assert.equal((await press(no)).status, 409, "a second button on the same row cannot replace the answer");
      assert.equal((await press(dismiss)).status, 409, "nor withdraw it");
      assert.equal(records(row.id).length, 1);
    }
    console.log("PASS Needs you buttons send the row's precondition and request id; double clicks and second buttons never replace the answer");

    {
      // The body Roadmap's buttons build, and what the page does with each response.
      const { answerBody, answerOutcome, newRequestId } = await import("../lib/decision-answer");
      const row = ask();
      const id = newRequestId();
      assert.match(id, /^[a-f0-9]{32}$/);
      assert.notEqual(newRequestId(), id);
      assert.deepEqual(answerBody("yes"), { choice: "yes" });
      const body = answerBody("yes", "unanswered", id);
      const first = await post(answer, row.id, body);
      assert.equal((await post(answer, row.id, body)).json.answer?.claim_digest, first.json.answer?.claim_digest, "the same shown state and id is an exact retry");
      const stale = await post(answer, row.id, answerBody("no", "unanswered", id));
      assert.deepEqual(answerOutcome(stale.status, stale.json), { ok: false, refresh: true, message: stale.json.error ?? null });
      assert.equal(answerOutcome(first.status, first.json).message, null);
      assert.match(answerOutcome(200, { delivery: { status: "no-task" } }).message ?? "", /not delivered/);
      assert.match(answerOutcome(200, { delivery: { status: "error", error: "x" } }).message ?? "", /pending: x/);
      assert.deepEqual(answerOutcome(500, { error: "boom" }), { ok: false, refresh: false, message: "boom" });
    }
    console.log("PASS Roadmap answer bodies retry exactly; a 409 refreshes and failed deliveries are shown");

    const job = ask("job", "fixture-job");
    const jobAnswer = await post(answer, job.id, { choice: "yes", expected: "unanswered", request_id: "click-job-1" });
    assert.equal(jobAnswer.json.answer?.rev, 1);
    assert.equal(jobAnswer.json.delivery, undefined);
    assert.equal(getDecision(stateDir, job.id)!.delivered_at, undefined, "a job answer waits for a prompt that contains it");
    console.log("PASS a job answer through the route is numbered and pending until its run");

    const failing = ask();
    fs.linkSync = (from, to) => { if (String(to).includes(".answers")) throw Object.assign(new Error(`EIO: i/o error, link '${String(from)}' -> '${String(to)}'`), { code: "EIO" }); return link(from, to); };
    syncBuiltinESMExports();
    const failed = await post(answer, failing.id, { choice: "yes", expected: "unanswered", request_id: "click-fail-1" });
    fs.linkSync = link; syncBuiltinESMExports();
    assert.equal(failed.status, 200);
    assert.equal(failed.json.delivery?.status, "error");
    assert.ok(!JSON.stringify(failed.json).includes(root) && !JSON.stringify(failed.json).includes(root.replace(/\\/g, "\\\\")), "no local path in the response");
    assert.equal(getDecision(stateDir, failing.id)!.answer?.rev, 1, "the answer is saved");
    assert.equal(getDecision(stateDir, failing.id)!.delivered_at, undefined, "and not falsely delivered");
    assert.equal(records(failing.id).length, 0);
    assert.ok(deliverPendingTaskAnswers({ stateDir, contentDir }).some((r) => r.id === failing.id && r.status === "written"));
    assert.equal(records(failing.id).length, 1);
    console.log("PASS a failed delivery after the claim is pending, then delivered once by the next reader");

    const until = String(Date.now() + 8000), holdSignal = join(root, "reader-holds-lock");
    const readers = Array.from({ length: 3 }, () => spawn(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), "reader", stateDir, contentDir, until, holdSignal], { stdio: ["ignore", "ignore", "pipe"], windowsHide: true }));
    const exited = readers.map((p) => new Promise<void>((resolve, reject) => { let err = ""; p.stderr!.on("data", (d) => (err += d)); p.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(err)))); }));
    // A saved but undelivered answer (a dashboard that stopped) for the readers to pick up.
    const seeded = ask();
    claimAnswer(stateDir, seeded.id, { expected: "unanswered", requestId: "seeded-0001", choice: "yes" });
    while (!fs.existsSync(holdSignal)) await new Promise((resolve) => setTimeout(resolve, 20));
    const raced: Decision[] = [seeded];
    let contended = 0;
    const routeDelivery: string[] = [];
    for (let i = 1; i < 8; i++) {
      const x = ask();
      raced.push(x);
      for (;;) {
        const res = await post(answer, x.id, { choice: "yes", expected: "unanswered", request_id: `click-race-${i}` });
        if (res.status === 200) { routeDelivery.push(res.json.delivery?.status ?? "none"); break; }
        assert.equal(res.status, 409); // lock contention with a reader: the same click again
        contended++;
      }
    }
    await Promise.all(exited);
    console.log(JSON.stringify({ raced: raced.length, contended, routeDelivery }));
    assert.ok(contended > 0, "the route really contended with a reader holding the lock");
    deliverPendingTaskAnswers({ stateDir, contentDir });
    for (const x of raced) {
      assert.equal(records(x.id).length, 1, `one record for ${x.id}`);
      assert.ok(getDecision(stateDir, x.id)!.delivered_at);
    }
    console.log("PASS dashboard answers racing three reader processes leave exactly one record each");
  } finally {
    fs.linkSync = link; syncBuiltinESMExports();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}
