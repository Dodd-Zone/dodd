// @selftest react-server
// The Review page's own part, on a made-up workspace with every kind (e2e/fixtures/review.mjs):
//   - every kind goes through its item's `actions`: each is offered once, with its own words, needs and request; the panel names no kind;
//   - what can't be shown in full can't be approved, and a public text is read before it is sent;
//   - what an answer means, also when none comes; a step that goes before and fails ends it;
//   - the rows: groups, the count, and the names of what can't be read;
//   - an item's own address, there and back, for every kind of id;
//   - several at once: each is sent as it was chosen, and what became of each is told apart;
//   - the revision on the page changes with what is read there, and not with a new reading of the same.
// The page in a browser is e2e/specs/38-review-list.spec.mjs. Nothing here is sent to a route.
//
//   node --conditions=react-server --import tsx scripts/review-page.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const workspace = fs.realpathSync.native(fs.mkdtempSync(path.join(tmpdir(), "dodd-review-page-")));
Object.assign(process.env, { DODD_HOME: workspace, DODD_SCHEDULER: "0" });
for (const key of ["DODD_TRUSTED_HOSTS", "DODD_ALLOW_REMOTE_WRITES", "DODD_GH_ACCOUNTS", "DODD_STAGING", "DODD_WORKSPACE"]) delete process.env[key];
const APP = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

let passed = 0;
const check = async (name: string, fn: () => unknown) => { await fn(); passed += 1; console.log(`  ok  ${name}`); };

async function main() {
  // Next's bundler gives a server file this part of next/navigation; plain Node would load the browser's.
  registerHooks({ resolve: (name, context, next) => next(name === "next/navigation" ? "next/dist/client/components/navigation.react-server.js" : name, context) });
  const { seedReview, writeLesson, writeSkill, fileOf, put } = await import("../e2e/fixtures/review.mjs");
  await seedReview(workspace);
  (await import("../e2e/fixtures/rounds.mjs")).addRound(workspace);
  const { loadReviewQueue } = await import("../lib/data/review-queue");
  const { loadOpenedItem, reviewRows } = await import("../lib/pages/review");
  const { barOf, followed, lookUp, NOT_POSTED, outcomeOf, readPosting, requestOf, sendDecision, unshown } = await import("../lib/review-decision");
  const { choicesOf, COUNTED, isCounted, KIND_CHOICES, KIND_NAMES, PROMISED, REVIEW_KINDS, reviewRequest } = await import("../lib/review-queue");
  type Item = Awaited<ReturnType<typeof loadReviewQueue>>["items"][number];
  type Opened = Awaited<ReturnType<typeof loadOpenedItem>>;
  const queue = await loadReviewQueue();
  assert.deepEqual(queue.unread, []);
  const all = [...queue.items, ...queue.held];
  const opened = new Map<string, Opened>();
  for (const i of all) opened.set(i.id, await loadOpenedItem(i.id));
  const find = (start: string) => { const i = all.find((x) => x.id.startsWith(start) || x.title.includes(start)); assert.ok(i, start); return i; };
  const POSTING = { title: "T", body: "B", repo: "acme/orbit", findings: 0, lines: [], expectedText: "e".repeat(64) };
  const TARGET = { id: "other", title: "Other", expected: "f".repeat(64), effect: "Adds it to the other one." };

  await check("every kind is in the workspace", () => {
    assert.deepEqual([...new Set(all.map((i) => i.kind))].sort(), [...REVIEW_KINDS].sort());
  });

  await check("the filter: every kind is found by one choice, and Questions finds one question and a round of them", async () => {
    const { matching, several } = await import("../lib/pages/list-spec");
    const fields = { kind: several<Item>("Kind", KIND_CHOICES, (i) => choicesOf(i.kind)) };
    const found = (kind: string) => [...new Set(matching(fields, { kind: [kind] }, all).map((i) => i.kind))].sort();
    assert.deepEqual(KIND_CHOICES.filter((c) => /question/i.test(c.label)), [{ value: "question", label: "Questions" }]);
    assert.deepEqual([found("question"), found("round")], [["question", "round"], ["round"]]);
    assert.deepEqual(KIND_CHOICES.flatMap((c) => found(c.value)).sort(), [...REVIEW_KINDS].sort(), "no kind is left out, and none is found twice");
  });

  await check("each action of each item is offered, in its own words, with its needs, and sends exactly its own request", () => {
    for (const item of all) {
      const seen = new Set<string>();
      for (const target of [null, TARGET]) for (const posting of [null, POSTING, { ...POSTING, findings: 1 }]) {
        if (posting && !item.actions.some((a) => a.preview)) continue;
        const bar = barOf(item, [], { target, posting });
        const ticks = new Set(bar.checks!.map((c) => c.id));
        assert.equal(new Set(bar.choices.map((c) => c.id)).size, bar.choices.length, item.id);
        for (const choice of bar.choices) {
          if (choice.id === NOT_POSTED) continue;
          const action = item.actions.find((a) => a.id === choice.id)!, at = `${item.id} ${choice.id}`;
          seen.add(action.id);
          assert.equal(choice.label, action.label, at);
          assert.equal(choice.tone === "destructive", Boolean(action.forGood), `${at}: what ends it for good looks like it`);
          assert.ok(choice.effect.startsWith(action.needs.includes("target") ? TARGET.effect : action.effect), at);
          assert.ok(choice.needs!.every((n) => ticks.has(n)), at);
          assert.deepEqual([choice.needs!.length > 0, choice.needsNote, Boolean(choice.field)], [action.needs.includes("reviewed"), action.needs.some((n) => n === "reason" || n === "note"), action.needs.includes("text")], at);
          assert.ok(!choice.needsNote || bar.note, `${at}: there is a field for what it needs`);
          if (!action.preview || posting) assert.equal(Boolean(choice.confirm), action.needs.includes("confirm"), at);
          if ("href" in action.call || (action.preview && !posting)) continue;
          const given = { reviewed: true, reason: "Because.", note: "Because.", text: "Mine.", confirm: true, target: TARGET, preview: POSTING.expectedText };
          assert.deepEqual(requestOf(action, { checks: ["reviewed"], note: "Because.", text: "Mine." }, { target, posting }), reviewRequest(action, given), at);
          if (action.needs.includes("reviewed")) assert.throws(() => requestOf(action, { checks: [], note: "", text: "" }, { target, posting }), /missing/, at);
        }
      }
      assert.deepEqual([...seen].sort(), item.actions.map((a) => a.id).sort(), `${item.id}: every action can be reached`);
      assert.equal(barOf(item, [], { target: null, posting: null }).choices.filter((c) => c.tone === "primary").length, isCounted(item) && !item.page && !item.actions.find((a) => a.primary)?.needs.includes("target") ? 1 : 0, `${item.id}: one main choice, and none where it can only be closed`);
    }
  });

  await check("the panel and its decisions name no kind and no route that decides", () => {
    for (const rel of ["components/review/ReviewPanel.tsx", "components/review/decisions.ts", "lib/review-decision.ts"]) {
      const code = fs.readFileSync(path.join(APP, rel), "utf8");
      for (const kind of REVIEW_KINDS) assert.doesNotMatch(code, new RegExp(`["'\`]${kind}["'\`]`), `${rel}: ${kind}`);
      assert.deepEqual((code.match(/\/api\/[\w/-]+/g) ?? []).filter((r) => !["/api/review/record", "/api/review/item"].includes(r)), [], rel);
    }
  });

  await check("a merge is offered once there is a target, and says what goes where", () => {
    const item = find("proposal:p-cache");
    const before = barOf(item, [], { target: null, posting: null });
    assert.ok(before.picks && !before.choices.some((c) => c.id === "merge"));
    const [target] = opened.get(item.id)!.targets;
    const merge = barOf(item, [], { target: target!, posting: null }).choices.find((c) => c.id === "merge")!;
    assert.equal(merge.effect, target!.effect);
    assert.match(merge.effect, new RegExp(target!.title));
  });

  await check("a text that can't be shown, or was cut, blocks what needs a reading, says which file, and leaves the rest", () => {
    const skill = find("activation:skill:claude/notes"), files = opened.get(skill.id)!.files;
    assert.ok(files.some((f) => f.fault && f.path === "old.md"));
    assert.deepEqual([skill.decidable, reviewRows(queue).rows.find((r) => r.id === skill.id)!.group], [false, "later"], "and the store offers no approval of it");
    assert.equal(barOf(find("activation:skill:claude/release"), files, { target: null, posting: null }).choices[0]!.blocked, "old.md can't be shown in full", "nor would the page");
    assert.equal(unshown([{ ...files[0]!, fault: null, cut: true }]), `${files[0]!.path} can't be shown in full`);
    assert.equal(unshown([{ ...files[0]!, fault: null, cut: false }]), null);
    const update = find("Record the new port"), broken = opened.get(update.id)!.files.map((f) => ({ ...f, cut: true }));
    const blocked = Object.fromEntries(barOf(update, broken, { target: null, posting: null }).choices.map((c) => [c.id, Boolean(c.blocked)]));
    assert.deepEqual(blocked, { apply: true, decline: false, "ask-changes": false });
  });

  await check("a text for the public is read first; with a finding only \"Post anyway\" posts it, without one only the first", () => {
    const item = find("proposal:p-mail"), at = (findings: number | null) => barOf(item, [], { target: null, posting: findings === null ? null : { ...POSTING, findings } });
    const first = at(null).choices;
    assert.ok(!first.some((c) => c.id === "issue-anyway"), "it isn't offered before a scan has found something");
    assert.match(first.find((c) => c.id === "issue")!.effect, /You read the exact text first\.$/);
    assert.equal(first.find((c) => c.id === "issue")!.confirm, undefined, "the first press only reads");
    assert.deepEqual(at(0).choices.map((c) => [c.id, c.confirm]), [["issue", "Post this text in acme/orbit?"], [NOT_POSTED, undefined]]);
    assert.deepEqual(at(2).choices.map((c) => [c.id, c.confirm]), [["issue-anyway", "Post this text in acme/orbit?"], [NOT_POSTED, undefined]]);
    const onlyClean = { actions: item.actions.filter((a) => a.id !== "issue-anyway") };
    assert.deepEqual(barOf(onlyClean, [], { target: null, posting: { ...POSTING, findings: 1 } }).choices.map((c) => c.id), [NOT_POSTED], "a work install can't post it at all");
    const issue = item.actions.find((a) => a.id === "issue")!;
    assert.equal(requestOf(issue, { checks: [], note: "", text: "" }, { target: null, posting: POSTING }).body.expectedText, POSTING.expectedText);
    assert.throws(() => requestOf(issue, { checks: [], note: "", text: "" }, { target: null, posting: null }), /missing: preview/);
    // After an attempt that nobody knows the end of, the question says "again", and only that attempt is answered.
    const twice = { ...POSTING, earlier: { attempt: "a1", issues: "https://github.com/acme/orbit/issues", words: "It may be there." } };
    assert.deepEqual(barOf(item, [], { target: null, posting: twice }).choices.map((c) => c.confirm), ["Post this text in acme/orbit again?", undefined]);
    assert.deepEqual([POSTING, twice].map((posting) => requestOf(issue, { checks: [], note: "", text: "" }, { target: null, posting }).body.again), [undefined, "a1"]);
  });

  const ACTION = { label: "Approve", effect: "Agents get it." };
  await check("what an answer means", () => {
    assert.deepEqual(outcomeOf(ACTION, 200, { ok: true }), { state: "applied", message: "Approve: Agents get it." });
    assert.deepEqual(outcomeOf(ACTION, 200, { declined: { warning: "The outcome isn't in the log." } }), { state: "applied", message: "Approve: Agents get it. The outcome isn't in the log.", heed: true });
    assert.deepEqual(outcomeOf(ACTION, 200, { approvalError: "the state is locked" }), { state: "applied", message: "Approve: Agents get it. It isn't approved yet: the state is locked.", heed: true });
    assert.deepEqual(outcomeOf(ACTION, 200, { outcome: { ref: "https://github.com/acme/orbit/issues/7" } }), { state: "applied", message: "Approve: Agents get it.", link: "https://github.com/acme/orbit/issues/7" });
    assert.equal("link" in outcomeOf(ACTION, 200, { outcome: { ref: "javascript:alert(1)" } }), false);
    // What was promised before the press, and didn't come true, isn't repeated; and none of it goes by itself.
    const accept = { label: "Accept", effect: `${PROMISED.approval} ${PROMISED.memory}` };
    assert.ok(find("candidate:c-port").actions.some((a) => a.effect.startsWith(PROMISED.approval)), "the effect is made of the same words");
    assert.deepEqual(outcomeOf(accept, 200, { memoryError: "EPERM: C:\\somewhere" }), { state: "applied", message: `Accept: ${PROMISED.approval} The memory file it came from stays as it is: it was changed since, or it couldn't be written.`, heed: true });
    assert.deepEqual(outcomeOf(accept, 200, { approvalError: "the state is locked" }), { state: "applied", message: `Accept: Writes the lesson. ${PROMISED.memory} It isn't approved yet: the state is locked.`, heed: true });
    for (const group of ["skill:claude/a", "*"]) assert.deepEqual(outcomeOf(ACTION, 200, { group: "skill:claude/a", problems: [{ group, code: "error", error: "C:\\somewhere" }] }), { state: "applied", message: "Approve: The approval is kept, but the copy that agents get couldn't be updated now. Dodd tries again the next time it delivers.", heed: true });
    assert.deepEqual(outcomeOf(ACTION, 200, { group: "skill:claude/a", problems: [{ group: "skill:claude/b", code: "damaged" }] }), { state: "applied", message: "Approve: Agents get it." }, "another group's problem");
    assert.deepEqual(outcomeOf(ACTION, 200, { status: "reconciled" }), { state: "applied", message: "Approve: All of its files were written, so it is done." });
    for (const [status, words] of [["returned_to_review", /None of its files was written/], ["needs_decision", /it stays interrupted/]] as const) {
      const outcome = outcomeOf(ACTION, 200, { status });
      assert.equal(outcome.state === "failed" && outcome.still, true, `${status}: it still waits`);
      assert.match((outcome as { message: string }).message, words);
    }
    assert.deepEqual(outcomeOf(ACTION, 409, { reason: "decided", at: "2026-12-01T00:00:00.000Z" }), { state: "already", at: "2026-12-01T00:00:00.000Z" });
    assert.deepEqual(outcomeOf(ACTION, 409, { reason: "decided" }), { state: "already", at: null });
    assert.deepEqual(outcomeOf(ACTION, 409, { reason: "changed", error: "It changed" }), { state: "failed", message: "It changed.", changed: true });
    assert.deepEqual(outcomeOf(ACTION, 409, { needsConfirm: true, error: "The scan found something" }), { state: "failed", message: "The scan found something." });
    assert.deepEqual(outcomeOf(ACTION, 500, { error: "The file is locked" }), { state: "failed", message: "The file is locked." });
    for (const said of ["Invalid queue JSON: C:\\made-up\\queue.json; preserve the file and restore a reviewed backup", "Unsupported or invalid queue state: /made-up/queue.json; preserve the file for review"]) {
      const damaged = outcomeOf(ACTION, 500, { error: said });
      assert.ok(damaged.state === "failed" && /damaged/.test(damaged.message) && !damaged.message.includes("made-up"), "no path in the sentence");
      assert.equal(damaged.details, said, "the exact words are kept beside it");
    }
    assert.deepEqual(outcomeOf(ACTION, 403, null), { state: "failed", message: "The dashboard answered with an error (403)." });
    for (const status of [200, 502, 504]) assert.deepEqual(outcomeOf(ACTION, status, null), { state: "uncertain" }, `${status} without words of the dashboard: nobody knows`);
  });

  await check("an open item is told apart: decided here, decided elsewhere, gone, and waiting again", () => {
    const was = { item: "it", decided: null, asOf: "2026-12-01T10:00:00.000Z" }, at = (time: string | null) => ({ decided: { at: time }, asOf: "2026-12-01T11:00:00.000Z" }), none = { missing: true as const, asOf: "2026-12-01T11:00:00.000Z" };
    const after = (now: object, here?: string, before: object = was) => { const next = followed({ ...was, ...before }, now as typeof was & { missing?: true }, here); return [next.item, next.missing ? "gone" : next.decided ? next.decided.at : "waits"]; };
    assert.deepEqual(after(at("2026-12-01T10:30:00.000Z")), ["it", "2026-12-01T10:30:00.000Z"]);
    assert.deepEqual(after(at("2026-12-01T09:59:59.500Z")), ["it", "2026-12-01T09:59:59.500Z"], "just before the reading was over");
    assert.deepEqual(after(at("2026-11-01T10:00:00.000Z")), [undefined, "gone"], "an older decision is not one about what stands here");
    assert.deepEqual(after(at(null)), ["it", null], "a store that keeps no time");
    assert.deepEqual(after(none), [undefined, "gone"]);
    assert.deepEqual(after(none, "failed"), [undefined, "gone"]);
    assert.deepEqual(after(none, "busy"), ["it", "waits"], "the answer comes, and then it is read again");
    assert.deepEqual(after(none, "applied"), ["it", null], "decided here, and the store keeps nothing of it");
    assert.deepEqual(after(none, undefined, { decided: { at: "2026-12-01T10:30:00.000Z" } }), ["it", "2026-12-01T10:30:00.000Z"], "and it stays decided with the next reading");
    assert.deepEqual(after({ item: "new", decided: null, asOf: "2026-12-01T11:00:00.000Z" }, "applied"), ["new", "waits"]);
  });

  await check("a decision is sent once; a step before it that fails ends it; without an answer nobody says it failed", async () => {
    const real = globalThis.fetch, sent: string[] = [];
    const answers = (...list: (Response | Error)[]) => { sent.length = 0; globalThis.fetch = (async (url: string) => { sent.push(String(url)); const a = list.shift()!; if (a instanceof Error) throw a; return a; }) as typeof fetch; };
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
    const held = find("candidate:c-held").actions.find((a) => a.first)!, call = { method: "POST" as const, path: "/then", body: {} }, action = { ...held, first: { ...held.first!, path: "/first" } };
    try {
      answers(json(200, {}), json(200, {}));
      assert.equal((await sendDecision(action, call, "E.")).state, "applied");
      assert.deepEqual(sent, ["/first", "/then"]);
      answers(json(409, { reason: "changed", error: "It changed" }));
      assert.deepEqual(await sendDecision(action, call, "E."), { state: "failed", message: "It changed.", changed: true });
      assert.deepEqual(sent, ["/first"]);
      answers(json(200, {}), new TypeError("Failed to fetch"));
      assert.deepEqual(await sendDecision(action, call, "E."), { state: "uncertain" });
      answers(new Response("<html>", { status: 502 }));
      assert.deepEqual(await sendDecision({ ...action, first: undefined }, call, "E."), { state: "uncertain" });

      for (const [body, state] of [[{ status: "decided", decidedAt: null }, "already"], [{ status: "waiting" }, "failed"], [{ status: "unknown" }, "failed"], [{ status: "unread", reason: "x" }, "uncertain"]] as const) {
        answers(json(200, body));
        assert.equal((await lookUp("question:Q-1")).state, state, body.status);
      }
      const text = { title: "T", body: "B", repo: "acme/orbit", findings: 0, lines: [], expectedText: "e" };
      answers(json(200, text));
      assert.deepEqual(await readPosting(call), text);
      const earlier = { attempt: "a1", issues: "https://github.com/acme/orbit/issues", words: "It may be there." };
      answers(json(200, { ...text, earlier }), json(200, { ...text, earlier: null }));
      assert.deepEqual([await readPosting(call), await readPosting(call)], [{ ...text, earlier }, text]);
      for (const lacks of ["repo", "expectedText", "title", "findings"]) {
        answers(json(200, { ...text, [lacks]: undefined }));
        assert.match((await readPosting(call) as { message: string }).message, /Nothing was posted/, lacks);
      }
      answers(new TypeError("Failed to fetch"));
      assert.match((await readPosting(call) as { message: string }).message, /^The text couldn't be read: the dashboard did not answer\. Nothing was posted/);
    } finally { globalThis.fetch = real; }
  });

  await check("an item's own address leads to it, whatever its id holds, and keeps the filter and the open part", async () => {
    const { itemHref, queueHref } = await import("../lib/pages/review-links");
    const { idOf } = await import("../lib/pages/words");
    const { parseReviewId } = await import("../lib/review-queue");
    for (const id of [...all.map((i) => i.id), "candidate:log:missions/a//summary.md#draft-1f", "inbound:feed/50% & more?"]) {
      const url = new URL(itemHref(id), "http://dodd.invalid"), [kind, ...rest] = url.pathname.split("/").slice(2);
      assert.deepEqual([rest.length, `${kind}:${rest.map(idOf).join("/")}`, url.search, url.hash], [1, id, "", ""]);
      assert.ok(parseReviewId(id));
    }
    const query = new URLSearchParams("q=a+b&kind=lesson,question&project=ORBIT&item=x&pane=compare&file=2&tab=history");
    assert.equal(itemHref("lesson:a", query), "/review/lesson/a?q=a+b&kind=lesson,question&project=ORBIT&pane=compare&file=2");
    assert.equal(queueHref(query), "/review?q=a+b&kind=lesson,question&project=ORBIT");
    assert.equal(queueHref(new URLSearchParams("pane=compare")), "/review");
  });

  await check("several: only what may be rejected together, as it was chosen, 50 at a time; each that didn't go through is named, and only what can be tried again stays", async () => {
    const { cameWords, chosenOf, closable, declineEach, notAmong, rejectChosen } = await import("../lib/review-several");
    const picked = all.flatMap((i) => chosenOf(i) ?? []);
    assert.deepEqual([notAmong(picked, all), notAmong(picked, all.filter((i) => i.id !== picked[0]!.id)), notAmong([], [])], [0, 1, 0]);
    for (const item of all) assert.equal(chosenOf(item)?.expected ?? null, item.rejectTogether ? (item.actions.find((a) => a.id === "reject")!.call as { body: { expected: string } }).body.expected : null, item.id);
    assert.deepEqual([...new Set(all.filter(chosenOf).map((i) => i.kind))].sort(), ["candidate", "proposal"]);
    const real = globalThis.fetch, sent: { items: { id: string; expected: string }[]; reason: string }[] = [];
    const answers = (...list: ((ids: string[]) => Response | Error)[]) => {
      sent.length = 0;
      globalThis.fetch = (async (_url: string, init: RequestInit) => { const body = JSON.parse(String(init.body)); sent.push(body); const a = list.shift()!((body.items ?? []).map((i: { id: string }) => i.id)); if (a instanceof Error) throw a; return a; }) as typeof fetch;
    };
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status }), lost = () => new TypeError("Failed to fetch");
    const some = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `proposal:p-${i}`, title: `T${i}`, expected: "a".repeat(64) }));
    const ok = (ids: string[]) => json({ done: ids, refused: [], outcomeFailed: [] });
    try {
      answers(ok, ok);
      assert.deepEqual(await rejectChosen(some(51), "Why."), { done: 51, left: [], named: [] });
      assert.deepEqual([sent.map((s) => s.items.length), sent[0]!.items[0], sent[1]!.reason], [[50, 1], { id: "proposal:p-0", expected: "a".repeat(64) }, "Why."]);
      answers(() => json({ done: ["proposal:p-0", "proposal:p-4"], refused: [{ id: "proposal:p-1", reason: "changed", message: "Changed." }, { id: "proposal:p-2", reason: "decided", message: "Decided." }, { id: "proposal:p-3", reason: "error", message: "Locked." }], outcomeFailed: ["proposal:p-4"] }));
      const came = await rejectChosen(some(6), "Why.");
      assert.deepEqual([came.done, came.left.map((c) => c.title), came.named.map((x) => x.name)], [2, ["T3", "T4", "T5"], ["T1", "T2", "T3", "T4", "T5"]]);
      assert.match(cameWords(came, 6), /^5 of 6 didn't go through as asked: T1, T2, T3 and 2 more$/);
      assert.equal(cameWords({ named: [{ name: "T1", reason: "Changed." }] }, 6), "T1: Changed.");
      // Without an answer nothing is said to have failed, and what wasn't sent stays, too.
      for (const none of [lost, () => new Response("<html>", { status: 502 }), () => json({}), () => new Response("ok")]) {
        answers(ok, none);
        const half = await rejectChosen(some(60), "Why.");
        assert.deepEqual([half.done, half.left.length, half.named.length], [50, 10, 10]);
        assert.match(half.named[0]!.reason, /it is not known whether it was rejected/);
      }
      answers(() => json({ error: "The reason must be at most 800 characters" }, 400));
      assert.deepEqual((await rejectChosen(some(1), "Why.")).named, [{ name: "T0", reason: "The reason must be at most 800 characters." }]);

      const left = closable(queue.items);
      assert.deepEqual(left.map((i) => i.leftover), [true, true]);
      answers(() => json({ error: "The file is locked" }, 500), () => json({ status: "declined" }));
      const closed = await declineEach(left);
      assert.deepEqual([closed.done, closed.named], [1, [{ name: left[0]!.title, reason: "The file is locked." }]]);
      assert.deepEqual(sent.map((s) => s), left.map((i) => (i.actions.find((a) => a.id === "decline")!.call as { body: unknown }).body), "each with its own request");
      answers(lost);
      const none = await declineEach(left);
      assert.deepEqual([none.done, none.named.length, sent.length], [0, 2, 1], "nothing more is sent to a dashboard that doesn't answer");
      answers(() => json({ reason: "decided", at: null }, 409), () => json({ status: "declined" }));
      assert.match((await declineEach(left)).named[0]!.reason, /already decided/);
    } finally { globalThis.fetch = real; }
  });

  await check("the note names each button it is for in its own quotes", () => {
    const notes = all.flatMap((i) => barOf(i, [], { target: null, posting: null }).note?.placeholder ?? []);
    assert.ok(notes.some((n) => n.includes("” or “")), "one of them is for several");
    for (const n of notes) assert.match(n!, /^Your note, for “[^”]+”(, “[^”]+”)*( or “[^”]+”)?$/);
  });

  await check("the rows: counted are those of the groups that wait; each broken kind has its name", () => {
    const page = reviewRows(queue), of = (group: string) => page.rows.filter((r) => r.group === group);
    assert.equal(page.rows.filter((r) => COUNTED.includes(r.group)).length, queue.count);
    assert.deepEqual(of("leftover").map((r) => r.item?.title), ["Record the old host", "Record the old name"].map((t) => `Can't be applied any more: "${t}", for the knowledge of ORBIT`));
    assert.equal(page.counts.waiting, queue.count);
    assert.deepEqual(of("later").map((r) => r.id), queue.items.filter((i) => !i.decidable).map((i) => i.id));
    assert.deepEqual(of("held").map((r) => r.id), ["candidate:c-held"]);
    assert.deepEqual(of("owner").map((r) => r.item === null && r.action.title), ["Sign the store agreement"]);
    assert.equal(new Set(page.rows.map((r) => r.id)).size, page.rows.length);
    assert.deepEqual([page.atLeast, page.partial], [false, []]);
    for (const source of [...REVIEW_KINDS, "roadmap", "project"] as const) {
      const [named] = reviewRows({ ...queue, partial: true, unread: [{ source, reason: "Why." }] }).partial;
      assert.deepEqual(named, { name: source === "roadmap" ? "Your roadmap steps" : source === "project" ? "Projects of these items" : KIND_NAMES[source][1], reason: "Why." });
    }
  });

  await check("a request of Inbound says what it is and where: two of them can have one title", () => {
    const facts = (start: string) => Object.fromEntries(opened.get(find(start).id)!.facts.map((f) => [f.label, f.value]));
    assert.deepEqual(facts("inbound:feed/acme/orbit#17"), { Kind: "Pull request", Repository: "acme/orbit", Number: "#17", Address: "https://github.com/acme/orbit/pull/17" });
    assert.deepEqual(facts("inbound:feed/deploy-1"), { Record: "deploy-1", Address: "https://example.org/deploy/1" });
  });

  await check("the revision on the page: the same for the same, another one as soon as anything of it changes", async () => {
    for (const item of all) {
      const again = await loadOpenedItem(item.id);
      assert.ok(again.shown, item.id);
      assert.equal(again.shown, opened.get(item.id)!.shown, `${item.id}: a new reading alone is no new revision`);
    }
    const report = find("feedback:"), file = `.dodd/feedback/${report.id.split(":")[1]}/report.json`, whole = JSON.parse(fs.readFileSync(fileOf(workspace, file), "utf8"));
    for (const change of [{ happened: "Else" }, { expected: "Else" }, { details: "Else" }, { page: "Else" }, { record: "/" }, { kind: "idea" }]) {
      put(workspace, file, { ...whole, ...change });
      assert.notEqual((await loadOpenedItem(report.id)).shown, opened.get(report.id)!.shown, `a report's ${Object.keys(change)[0]}`);
    }
    put(workspace, file, whole);
    assert.equal((await loadOpenedItem(report.id)).shown, opened.get(report.id)!.shown);
    const lesson = find("lesson:read-first"), was = opened.get(lesson.id)!.shown;
    writeLesson(workspace, "read-first", { extra: "always: true\n", body: "Read everything first.", hours: 36 });
    assert.notEqual((await loadOpenedItem(lesson.id)).shown, was, "its text");
    const skill = find("activation:skill:claude/release"), before = opened.get(skill.id)!.shown;
    writeSkill(workspace, "release", "Third.");
    assert.notEqual((await loadOpenedItem(skill.id)).shown, before, "a file of it");
  });

  await check("an item that is decided, one that never was and one that can't be read are told apart", async () => {
    const unknown = await loadOpenedItem("question:Q-neverasked");
    assert.equal(unknown.missing, true);
    const file = ".dodd/lessons/queue.json", whole = fs.readFileSync(fileOf(workspace, file), "utf8");
    put(workspace, file, "{");
    assert.equal((await loadOpenedItem("candidate:c-port")).error?.reason, "The lesson candidates can't be read.");
    const decided = JSON.parse(whole);
    decided.items.find((i: { cid: string }) => i.cid === "c-port").status = "rejected";
    put(workspace, file, decided);
    const gone = await loadOpenedItem("candidate:c-port");
    assert.deepEqual([gone.item, gone.decided, gone.missing, gone.error], [null, { at: null }, undefined, undefined]);
    assert.deepEqual([gone.past?.title, gone.past?.outcome], ["Check the port first", "rejected"], "it keeps its name");
  });

  await check("an open feedback report: kept elsewhere, rejected elsewhere, rejected here, and a refusal that comes late are told apart", async () => {
    const { decideFeedback, feedbackDigest, getFeedback } = await import("@dodd/tasks/feedback");
    const id = find("feedback:").id, ref = id.split(":")[1]!, state = path.join(workspace, ".dodd"), file = `.dodd/feedback/${ref}/report.json`, whole = fs.readFileSync(fileOf(workspace, file), "utf8");
    const decide = (action: "keep" | "reject") => decideFeedback(state, ref, action, feedbackDigest(getFeedback(state, ref)!));
    const was = await loadOpenedItem(id), now = async (here?: string) => { const next = followed(was, await loadOpenedItem(id), here); return [Boolean(next.item), next.missing ? "gone" : next.decided ? next.decided.at : "waits"]; };
    assert.deepEqual([await now(), await now("failed")], [[true, "waits"], [true, "waits"]], "a refusal leaves it as it was");
    decide("keep");
    assert.deepEqual(await now(), [true, getFeedback(state, ref)!.keptAt]);
    put(workspace, file, whole);
    decide("reject");
    assert.deepEqual(await now(), [false, "gone"], "nothing says that it was decided");
    assert.deepEqual(await now("busy"), [true, "waits"], "nothing is said before the answer is there");
    assert.deepEqual(await now("applied"), [true, null], "rejected on this page: it was decided, though its store keeps nothing");
    put(workspace, file, whole);
    // Each answer is all or nothing, so what was promised is what is said.
    const words = Object.fromEntries(find("feedback:").actions.map((a) => [a.id, outcomeOf(a, 200, a.id === "keep" ? { state: "kept" } : { id: ref, deleted: true })]));
    assert.deepEqual(words, { keep: { state: "applied", message: "Keep: Keeps the report in this workspace. Nothing is sent." }, reject: { state: "applied", message: "Reject: Deletes the report for good. Only the time is kept, and that a report was rejected." } });
  });

  console.log(`review-page selftest: ${passed} passed`);
}

main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(async () => {
  (await import("../lib/content-watch")).closeContentWatchers();
  (await import("../lib/jobs")).getJobsService().close();
  fs.rmSync(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});
