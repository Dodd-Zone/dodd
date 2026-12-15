// Self-test: job- and session-asked decisions publish one short shareable outcome.
//   node --import tsx src/decision-outcomes.selftest.ts   (from packages/tasks)
import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { publishOutcome, readOutcome } from "@dodd/core-lib/outcomes";
import { answerAndDeliver, answerDecision, decisionQueueState, answerPreconditionOf, askDecision, claimAnswer, claimWithdrawal, getDecision, markDelivered, withdrawDecision } from "./decisions.ts";
import { openTaskStore } from "./store.ts";
import { readActivity } from "./activity.ts";

let n = 0;
const ok = (c: unknown, m: string) => { n += 1; assert.ok(c, m); };
const eq = (a: unknown, b: unknown, m: string) => { n += 1; assert.deepEqual(a, b, m); };

const root = fs.mkdtempSync(join(tmpdir(), "dodd-decision-outcomes-"));
const contentDir = join(root, "content");
const stateDir = join(root, ".dodd");
fs.mkdirSync(contentDir);
const outDir = join(contentDir, "outcomes", "decision");
const files = () => (fs.existsSync(outDir) ? fs.readdirSync(outDir).sort() : []);
const read = (id: string) => fs.readFileSync(join(outDir, `${id.toLowerCase()}.md`), "utf8");
const ask = (kind: "job" | "session" | "task", ref: string, context?: string) =>
  askDecision(stateDir, { question: "Ship on Friday?", options: ["yes", "no"], ...(context ? { context } : {}), asked_by: { kind, ref } });

try {
  // Absent is not empty: the queue folder was never written, exists with no question, or has some.
  eq(decisionQueueState(stateDir), "absent", "no decisions folder: absent");
  fs.mkdirSync(join(stateDir, "decisions"), { recursive: true });
  fs.writeFileSync(join(stateDir, "decisions", "Q-abc123.lock"), "");
  eq(decisionQueueState(stateDir), "empty", "a decisions folder with no question (only a stray file) is empty");

  // A pending question is private: nothing tracked until it is answered.
  const job = ask("job", "nightly-digest", "Private context: the staging password is hunter2secret");
  eq(files(), [], "asking publishes nothing");
  eq(decisionQueueState(stateDir), "present", "a queue with a question is present");

  // Answering publishes one outcome that carries the result, not the note or the context.
  const answered = answerDecision(stateDir, job.id, "yes", "note: call me on 555-0100");
  eq(files(), [`${job.id.toLowerCase()}.md`], "one file for the effect");
  const text = read(job.id);
  ok(text.includes('effect: "answered"') && text.includes('subject: "job nightly-digest"') && text.includes("Ship on Friday? -> yes"), "result and asker are recorded");
  ok(!text.includes("555-0100") && !text.includes("hunter2secret") && !text.includes("staging"), "note and context stay private");
  eq(readOutcome(root, "decision", job.id).outcome!.at, answered.answer!.at, "the outcome time is the answer time");

  // A retry that finds the answer already consumed writes nothing new.
  const before = fs.statSync(join(outDir, `${job.id.toLowerCase()}.md`)).mtimeMs;
  markDelivered(stateDir, [{ id: job.id, answer: answered.answer }]);
  eq(files(), [`${job.id.toLowerCase()}.md`], "delivery adds no second file");
  ok(read(job.id) === text && fs.statSync(join(outDir, `${job.id.toLowerCase()}.md`)).mtimeMs === before, "delivery rewrites nothing");
  ok(getDecision(stateDir, job.id)!.delivered_at, "the answer was delivered");

  // A changed legacy answer is a new state of the same effect: the file is replaced, not duplicated.
  answerDecision(stateDir, job.id, "no");
  eq(files(), [`${job.id.toLowerCase()}.md`], "a re-answer keeps one file");
  ok(read(job.id).includes("Ship on Friday? -> no"), "and it shows the latest answer");

  // A free-text answer with a secret is redacted before it is tracked.
  const secret = ask("session", "s-1");
  answerAndDeliver(openTaskStore({ contentDir, stateDir }), stateDir, secret.id, `use token ghp_${"a1".repeat(20)} please`);
  ok(!read(secret.id).includes("ghp_") && read(secret.id).includes("-> other (free text)"), "a free-text answer is recorded as such, never its words");
  ok(read(secret.id).includes('subject: "session s-1"'), "a session-asked question publishes too");

  // A task's question already lands in the task's notes: no second record.
  const store = openTaskStore({ contentDir, stateDir });
  const task = store.create({ title: "A task that asks" } as never);
  const asked = ask("task", task.id);
  answerAndDeliver(store, stateDir, asked.id, "yes");
  ok(!files().includes(`${asked.id.toLowerCase()}.md`), "a task question gets no outcome");
  ok(store.get(task.id)!.body.includes("Answered"), "its answer is in the task's notes");

  // Withdrawal: a real one is an outcome; withdrawing an answered question changes nothing.
  const dropped = ask("job", "weekly");
  withdrawDecision(stateDir, dropped.id, "dismissed");
  ok(read(dropped.id).includes('effect: "withdrawn"') && read(dropped.id).includes("-> withdrawn") && !read(dropped.id).includes("dismissed"), "a withdrawal is recorded without its reason");
  ok(JSON.parse(fs.readFileSync(join(stateDir, "decisions", `${dropped.id}.json`), "utf8")).withdrawn?.reason === "dismissed", "the private question keeps the reason and a withdrawn marker");
  const before2 = read(job.id);
  withdrawDecision(stateDir, job.id, "dismissed");
  ok(read(job.id) === before2, "withdrawing an answered question does not rewrite its outcome");

  // Numbered claims (dormant storage): answer, then a later withdrawal replaces the state.
  const numbered = ask("job", "claimed");
  const claimed = claimAnswer(stateDir, numbered.id, { expected: answerPreconditionOf(numbered), requestId: "request-one", choice: "yes" });
  ok(read(numbered.id).includes('effect: "answered"'), "a claimed answer publishes");
  await new Promise((r) => setTimeout(r, 5));
  claimWithdrawal(stateDir, numbered.id, { expected: answerPreconditionOf(claimed), requestId: "request-two", reason: "stale" });
  ok(read(numbered.id).includes('effect: "withdrawn"') && read(numbered.id).includes("-> withdrawn") && !read(numbered.id).includes("stale"), "a later claim replaces the state");
  eq(files().filter((f) => f === `${numbered.id.toLowerCase()}.md`).length, 1, "still one file for the question");

  // Question text is masked and cut, whatever it holds.
  const leaky = askDecision(stateDir, { question: `Mail ${["pat", "example-corp.com"].join("@")} the file at ${["C:", "Users", "someone", "plan.docx"].join("\\")} with password: hunter2opensesame ${"and so on ".repeat(20)}`, options: ["yes", "no"], asked_by: { kind: "job", ref: "report" } });
  answerDecision(stateDir, leaky.id, "yes");
  ok(!/pat@|someone|hunter2|plan\.docx/.test(read(leaky.id)) && read(leaky.id).split("\n").find((l) => l.startsWith("summary:"))!.length < 160, "an email, a path and a password in the question are not tracked, and the question is cut");

  // A long question never pushes the answer out, and a long option still shows.
  const longOpt = "o".repeat(110);
  const long = askDecision(stateDir, { question: `${"What should we do about the very long matter? ".repeat(10)}`, options: [longOpt, "no"], asked_by: { kind: "job", ref: "long" } });
  answerDecision(stateDir, long.id, longOpt);
  ok(read(long.id).trimEnd().endsWith(`-> ${longOpt}`), "the result survives a 500-character question");

  // A withdrawal whose publish failed is repaired by withdrawing again.
  const lost = askDecision(stateDir, { question: "Drop this one?", options: ["yes", "no"], asked_by: { kind: "job", ref: "lost" } });
  fs.mkdirSync(join(root, "content", "outcomes"), { recursive: true });
  fs.rmSync(join(root, "content", "outcomes", "decision"), { recursive: true, force: true });
  fs.writeFileSync(join(root, "content", "outcomes", "decision"), "a file where the folder belongs");
  withdrawDecision(stateDir, lost.id, "dismissed");
  ok(JSON.parse(fs.readFileSync(join(stateDir, "decisions", `${lost.id}.json`), "utf8")).withdrawn?.reason === "dismissed", "the failed publish left the withdrawal recorded on the private row");
  fs.rmSync(join(root, "content", "outcomes", "decision"));
  withdrawDecision(stateDir, lost.id, "dismissed");
  ok(read(lost.id).includes('effect: "withdrawn"'), "withdrawing again publishes it");

  // The sequence grows with every real change even if the clock goes back: an outcome with a later sequence is passed.
  const clock = ask("job", "clock");
  const future = Date.now() + 10_000_000;
  publishOutcome(root, { store: "decision", id: clock.id, seq: future, effect: "answered", at: new Date(future).toISOString(), subject: "job clock", summary: "Ship on Friday? -> no" });
  answerDecision(stateDir, clock.id, "yes");
  const advanced = readOutcome(root, "decision", clock.id).outcome!;
  ok(advanced.summary.endsWith("-> yes") && advanced.seq === future + 1, "a state change after a later-dated outcome still replaces it");
  markDelivered(stateDir, [{ id: clock.id, answer: getDecision(stateDir, clock.id)!.answer }]);
  eq(readOutcome(root, "decision", clock.id).outcome!.seq, future + 1, "and delivery does not bump it again");

  // Publishing never blocks the effect, and the next delivery retries it.
  const lone = fs.mkdtempSync(join(tmpdir(), "dodd-decision-outcomes-nocontent-"));
  const loneState = join(lone, ".dodd");
  const q = askDecision(loneState, { question: "Ship on Friday?", options: ["yes", "no"], asked_by: { kind: "job", ref: "x" } });
  const done = answerDecision(loneState, q.id, "yes");
  ok(done.answer && !fs.existsSync(join(lone, "content")), "with no content folder the answer stands and nothing is created");
  ok(readActivity(loneState, {}).some((e) => e.kind === "outcome.unpublished" && e.ref === q.id), "an outcome that could not be written is recorded in Activity");
  fs.mkdirSync(join(lone, "content"));
  markDelivered(loneState, [{ id: q.id, answer: done.answer }]);
  eq(readOutcome(lone, "decision", q.id).state, "present", "delivery publishes the outcome the first attempt could not");
  fs.rmSync(lone, { recursive: true, force: true });
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
console.log(`decision outcomes selftest: ${n} checks passed`);
