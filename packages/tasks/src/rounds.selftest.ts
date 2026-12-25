// Rounds of questions: what is asked, typed, sent and read, and what is refused. Temp folders only.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { BRIEF_MAX_CHARS, briefRounds, buildBrief } from "./brief.ts";
import { readDecisions } from "./decisions.ts";
import { feedLogRows } from "./feed.ts";
import { closedSince, countsOf, draftOf, isRoundOpen, lastDecided, nextOpen, stateOf, type DraftInput, type Round } from "./round-model.ts";
import { lookDigest, readDrafts, saveDraft, sendAnswers, takeRecommendations, undoRecommendations } from "./round-owner.ts";
import { askRound, getRound, readAnswers, readRounds, replyInRound, RoundError, roundFile, withdrawFromRound } from "./rounds.ts";

const [, , mode, childState, childId, childQuestion] = process.argv;
if (mode === "type") {
  // One of several programs that write at the same moment. Each waits its turn, as the page does when the lock is taken.
  for (let left = 60; ; left--) {
    try { saveDraft(childState!, childId!, childQuestion!, null, { choices: ["A"] }); break; } catch (e) { if ((e as { errcode?: number }).errcode !== 5 || !left) throw e; }
  }
  process.exit(0);
}

const root = mkdtempSync(join(tmpdir(), "dodd-rounds-"));
let n = 0;
const fresh = () => join(root, String(++n), ".dodd");
const ASK = {
  title: "Reading list app", settles: "What is built first.", project: "READ", asked_by: { kind: "session" as const, ref: "s-1" },
  questions: [
    { section: "First", question: "Where does it run?", kind: "one" as const, options: [{ label: "A", recommended: true, for: ["Nothing to install"], against: ["Needs a connection"] }, { label: "B" }] },
    { section: "First", question: "What has to work?", kind: "many" as const, options: [{ label: "A", recommended: true }, { label: "B", recommended: true }, { label: "C" }] },
    { section: "Name", question: "What is it called?", kind: "text" as const, recommended: "Shelf" },
    { question: "What do you see first?", kind: "one" as const, options: [{ label: "A" }, { label: "B" }] },
  ],
};
const typed = (s: string, id: string, q: string, input: DraftInput) => saveDraft(s, id, q, draftOf(getRound(s, id).questions.find((x) => x.id === q)!, readDrafts(s, id))?.key ?? null, input);
const looked = (s: string, id: string, ...ids: string[]) => {
  const drafts = readDrafts(s, id);
  return Object.fromEntries(getRound(s, id).questions.filter((q) => ids.includes(q.id)).map((q) => [q.id, lookDigest(q, draftOf(q, drafts))]));
};
const q = (r: Round, id: string) => r.questions.find((x) => x.id === id)!;
const refuses = (code: string, why: string | null, fn: () => unknown) => assert.throws(fn, (e: unknown) => {
  assert.ok(e instanceof RoundError, String(e));
  assert.deepEqual([e.code, e.refused[0]?.why ?? null], [code, why], e.message);
  return true;
});

try {
  { // Asking: one file, and nothing for the reader of single questions
    const s = fresh(), r = askRound(s, ASK, "claude-code");
    assert.deepEqual(readdirSync(join(s, "decisions")), [`${r.id}.json`]);
    assert.deepEqual([r.schema, r.agent, r.questions.map((x) => x.id)], [1, "claude-code", ["1", "2", "3", "4"]]);
    assert.deepEqual(readDecisions(s), { decisions: [], unread: [] }, "an older Dodd sees no question and no fault");
    assert.deepEqual(readRounds(s).rounds, [r]);
    for (const change of Object.values({
      "no options": { kind: "one", options: undefined }, "two recommended": { options: [{ label: "A", recommended: true }, { label: "B", recommended: true }] },
      "same words": { options: [{ label: "Yes" }, { label: "yes " }] }, "one option": { options: [{ label: "A" }] }, "unknown field": { answer: { choices: ["A"], by: "me" } },
      "text with options": { kind: "text" },
    })) refuses("invalid", null, () => askRound(s, { ...ASK, questions: [{ ...ASK.questions[0], ...change }] }));
    assert.equal(readRounds(s).rounds.length, 1);
    for (let i = 1; i < 20; i++) askRound(s, ASK);
    refuses("full", null, () => askRound(s, ASK));
  }

  { // Typing: kept in a file of its own; a second window never writes over the first
    const s = fresh(), { id } = askRound(s, ASK), before = readFileSync(roundFile(s, id), "utf8");
    const first = saveDraft(s, id, "1", null, { choices: ["B"], note: "x" })!;
    assert.equal(readFileSync(roundFile(s, id), "utf8"), before, "typing doesn't write the round");
    refuses("refused", "changed", () => saveDraft(s, id, "1", null, { choices: ["A"] }));
    assert.deepEqual(readDrafts(s, id)["1"], first);
    const second = saveDraft(s, id, "1", first.key, { choices: ["A"] })!;
    refuses("refused", "changed", () => saveDraft(s, id, "1", first.key, { choices: ["B"] }));
    assert.equal(saveDraft(s, id, "1", second.key, {}), null);
    assert.deepEqual(readDrafts(s, id), {});
    for (const wrong of [{ choices: ["Z"] }, { choices: ["A", "B"] }, { text: "x" }, { note: "x".repeat(2001) }]) refuses("invalid", null, () => saveDraft(s, id, "1", null, wrong));
    assert.deepEqual(typed(s, id, "2", { choices: ["C", "A"] })!.choices, ["A", "C"], "in the order of the question");
  }

  { // Recommendations: only where nothing is chosen; Undo takes back only what is still that
    const s = fresh(), { id } = askRound(s, ASK);
    typed(s, id, "1", { choices: ["B"] });
    typed(s, id, "2", { discuss: true, note: "why both?" });
    typed(s, id, "3", { note: "short, please" });
    assert.deepEqual(takeRecommendations(s, id), ["3"]);
    const now = readDrafts(s, id);
    assert.deepEqual([now["1"]!.choices, now["2"]!.choices, now["2"]!.discuss, now["3"]!.text, now["3"]!.note, now["4"]], [["B"], undefined, true, "Shelf", "short, please", undefined]);
    assert.deepEqual(countsOf(getRound(s, id).questions, now), { total: 4, answered: 2, discuss: 1, sent: 0, ready: 3 });
    assert.equal(nextOpen(getRound(s, id), now)?.id, "4");
    assert.deepEqual(undoRecommendations(s, id), ["3"]);
    assert.deepEqual([readDrafts(s, id)["3"]!.text, readDrafts(s, id)["3"]!.note, readDrafts(s, id)["1"]!.choices], [undefined, "short, please", ["B"]]);
    takeRecommendations(s, id);
    typed(s, id, "3", { text: "Shelves" });
    assert.deepEqual(undoRecommendations(s, id), [], "changed since: it is the owner's own answer now");
  }

  { // Sending: what the look showed, all or nothing; part of it now and the rest later
    const s = fresh(), { id } = askRound(s, ASK);
    typed(s, id, "1", { choices: ["A"] });
    typed(s, id, "3", { text: "Shelf", note: " maybe " });
    const look = looked(s, id, "1", "3");
    typed(s, id, "3", { text: "Shelves" });
    refuses("refused", "changed", () => sendAnswers(s, id, look));
    assert.equal(q(getRound(s, id), "1").answer, undefined, "nothing at all was sent");
    refuses("invalid", null, () => sendAnswers(s, id, {}));
    refuses("refused", "empty", () => sendAnswers(s, id, looked(s, id, "4")));
    const sent = sendAnswers(s, id, looked(s, id, "1", "3"));
    assert.deepEqual([q(sent, "1").answer!.choices, q(sent, "1").answer!.by, q(sent, "3").answer!.text, stateOf(q(sent, "4")), isRoundOpen(sent)], [["A"], "me", "Shelves", "open", true]);
    assert.deepEqual(readDrafts(s, id), {}, "what was sent isn't typed any more");
  }

  { // An answer changes until it is read, and not after
    const s = fresh(), { id } = askRound(s, ASK);
    typed(s, id, "1", { choices: ["A"] });
    sendAnswers(s, id, looked(s, id, "1"));
    typed(s, id, "1", { choices: ["B"] });
    const changed = sendAnswers(s, id, looked(s, id, "1"));
    assert.deepEqual([q(changed, "1").answer!.choices, q(changed, "1").answer!.changed], [["B"], true]);
    typed(s, id, "1", { choices: ["A"] });
    const look = looked(s, id, "1"), read = readAnswers(s, id, "codex");
    assert.deepEqual([q(read, "1").answer!.choices, q(read, "1").answer!.read!.by, stateOf(q(read, "1"))], [["B"], "codex", "read"]);
    refuses("refused", "read", () => sendAnswers(s, id, look));
    refuses("refused", "read", () => typed(s, id, "1", { choices: ["A"], note: "late" }));
    assert.equal(typed(s, id, "1", {}), null, "what was typed can still be put away");
    const stored = readFileSync(roundFile(s, id), "utf8");
    readAnswers(s, id, "someone-else");
    assert.equal(readFileSync(roundFile(s, id), "utf8"), stored, "the first reading counts");
  }

  { // Discuss: the note goes to the agent, the reply stands under it, and the owner decides
    const s = fresh(), { id } = askRound(s, ASK);
    typed(s, id, "4", { discuss: true, note: "What is cheaper?" });
    typed(s, id, "1", { discuss: true });
    sendAnswers(s, id, looked(s, id, "1", "4"));
    assert.deepEqual([stateOf(q(getRound(s, id), "4")), takeRecommendations(s, id)], ["discussing", ["2", "3"]], "one that is talked about is the owner's to decide");
    assert.equal(q(readAnswers(s, id, "codex"), "4").talk![0]!.read!.by, "codex");
    typed(s, id, "4", { choices: ["A"] });
    const look = looked(s, id, "4");
    replyInRound(s, id, "4", "B is cheaper.", "codex");
    refuses("refused", "changed", () => sendAnswers(s, id, look)); // the reply came after the look
    const done = sendAnswers(s, id, looked(s, id, "4"));
    assert.deepEqual([q(done, "4").talk!.map((t) => t.by), q(done, "4").answer!.choices], [["me", "agent"], ["A"]]);
    refuses("closed", null, () => replyInRound(s, id, "4", "Too late", "codex"));
  }

  { // Withdrawn while the page is open: nothing of the send goes out, and the rest can still be sent
    const s = fresh(), { id } = askRound(s, ASK);
    typed(s, id, "1", { choices: ["A"] });
    typed(s, id, "4", { choices: ["A"] });
    const look = looked(s, id, "1", "4");
    withdrawFromRound(s, id, { question: "4", reason: "Not needed", by: "agent", name: "codex" });
    refuses("refused", "withdrawn", () => sendAnswers(s, id, look));
    refuses("refused", "withdrawn", () => typed(s, id, "4", { choices: ["B"] }));
    sendAnswers(s, id, looked(s, id, "1"));
    const all = withdrawFromRound(s, id, { reason: "Plan changed", by: "agent" });
    assert.deepEqual([isRoundOpen(all), all.withdrawn!.by, stateOf(q(all, "1")), q(all, "4").withdrawn!.reason], [false, "agent", "sent", "Not needed"]);
  }

  { // A file that is damaged, newer or gone is named, and never written over
    const s = fresh(), { id } = askRound(s, ASK), file = roundFile(s, id), good = readFileSync(file, "utf8");
    typed(s, id, "1", { choices: ["A"] });
    const look = looked(s, id, "1");
    for (const [code, text] of [
      ["damaged", "{"], ["damaged", good.replace('"kind": "text"', '"kind": "prose"')], ["damaged", good.replace(id, "R-other00")], ["damaged", "null"], ["newer", good.replace('"schema": 1', '"schema": 2')],
    ] as const) {
      writeFileSync(file, text);
      for (const write of [() => typed(s, id, "1", {}), () => sendAnswers(s, id, look), () => takeRecommendations(s, id), () => readAnswers(s, id, "x"), () => replyInRound(s, id, "1", "x", "x"), () => withdrawFromRound(s, id, { reason: "x", by: "agent" })]) refuses(code, null, write);
      assert.equal(readFileSync(file, "utf8"), text);
      const { rounds, unread } = readRounds(s);
      assert.deepEqual([rounds.length, unread.length, unread[0]!.id], [0, 1, id]);
      assert.ok(!unread[0]!.reason.includes(root), "no path of this computer");
    }
    rmSync(file);
    assert.deepEqual(readRounds(s).unread.map((u) => u.id), [id], "a round that is gone is named by what was typed for it");
    writeFileSync(file, good);
    const drafts = roundFile(s, id, ".draft");
    writeFileSync(drafts, "{");
    for (const write of [() => saveDraft(s, id, "1", null, { choices: ["B"] }), () => takeRecommendations(s, id), () => sendAnswers(s, id, look)]) refuses("damaged", null, write);
    assert.equal(readFileSync(drafts, "utf8"), "{");
    refuses("missing", null, () => getRound(s, "../../x"));
  }

  { // What a later Dodd added stays in the file
    const s = fresh(), { id } = askRound(s, ASK), file = roundFile(s, id);
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), later: { x: 1 } }));
    typed(s, id, "1", { choices: ["A"] });
    sendAnswers(s, id, looked(s, id, "1"));
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")).later, { x: 1 });
  }

  { // Sent, and the program ended before the draft was put away: it is neither open nor sent twice
    const s = fresh(), { id } = askRound(s, ASK);
    typed(s, id, "1", { choices: ["A"] });
    const left = readFileSync(roundFile(s, id, ".draft"), "utf8");
    const sent = sendAnswers(s, id, looked(s, id, "1"));
    writeFileSync(roundFile(s, id, ".draft"), left);
    assert.deepEqual(countsOf(sent.questions, readDrafts(s, id)), { total: 4, answered: 1, discuss: 0, sent: 1, ready: 0 });
  }

  { // Several programs at the same moment: nobody's answer is lost
    const s = fresh(), many = { ...ASK, questions: Array.from({ length: 6 }, () => ASK.questions[0]!) }, { id } = askRound(s, many);
    const codes = await Promise.all(many.questions.map((_, i) => new Promise((done) => {
      spawn(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), "type", s, id, String(i + 1)], { stdio: ["ignore", "ignore", "inherit"], windowsHide: true }).on("exit", done);
    })));
    assert.deepEqual([codes, Object.keys(readDrafts(s, id)).sort()], [[0, 0, 0, 0, 0, 0], ["1", "2", "3", "4", "5", "6"]]);
  }

  { // Since when it no longer waits: never later than it was
    const at = (day: number) => `2026-12-${String(day).padStart(2, "0")}T09:00:00.000Z`, by = "me" as const;
    const of = (questions: object[], more: object = {}) => ({ ...getAsked, ...more, created: at(1), questions: questions.map((x, i) => ({ id: `${i + 1}`, question: "Which way?", kind: "text", ...x })) }) as Round;
    const getAsked = askRound(fresh(), ASK), sent = (day: number, more: object = {}) => ({ answer: { text: "A", at: at(day), by, ...more } }), taken = { at: at(4), reason: "Settled", by };
    const both = (r: Round) => [closedSince(r), lastDecided(r)];
    assert.deepEqual(both(of([{}])), [null, null]);
    assert.deepEqual(both(of([sent(3), {}])), [null, at(3)], "one question still waits");
    assert.deepEqual(both(of([sent(3), { withdrawn: taken }])), [at(4), at(4)]);
    assert.deepEqual(both(of([sent(3), sent(9, { changed: true })])), [at(3), at(9)], "when the changed one was sent first isn't kept");
    assert.deepEqual(both(of([sent(9, { changed: true })])), [at(1), at(9)]);
    assert.deepEqual(both(of([{ withdrawn: taken }], { withdrawn: taken })), [at(4), at(4)]);
  }

  { // The brief and the feed
    const s = fresh(), r = askRound(s, { ...ASK, title: "Reading `list` app" }), done = askRound(s, ASK);
    withdrawFromRound(s, done.id, { reason: "Settled", by: "agent" });
    withdrawFromRound(s, r.id, { question: "4", reason: "Settled", by: "agent" });
    typed(s, r.id, "1", { choices: ["A"] });
    typed(s, r.id, "3", { text: "Typed only" });
    sendAnswers(s, r.id, looked(s, r.id, "1"));
    const open = briefRounds(readRounds(s).rounds);
    assert.deepEqual(open, [{ id: r.id, title: r.title, answered: 1, total: 3 }], "what is typed and not sent isn't told");
    const brief = (more: object) => buildBrief({ tasks: [], decisions: [], missions: [], jobs: [], paused: false, untracked: { count: 0, labels: [] }, needsYou: [], source: "files", ...more });
    assert.ok(brief({ rounds: open }).includes(`Rounds of questions: 1\n- ${r.id} Reading \`list\` app (1 of 3 answered)\n`));
    assert.doesNotMatch(brief({ rounds: open }), /^Nothing\.$/m);
    assert.match(brief({ rounds: open, unread: ["rounds"] }), /^Rounds of questions: at least 1 \(not all could be read\)$/m);
    assert.match(brief({ unread: ["rounds"] }), /^Rounds of questions: unknown \(they could not be read\)\.$/m);
    assert.doesNotMatch(brief({ unread: ["rounds"] }), /^Nothing\.$/m);
    assert.match(brief({}), /^Nothing\.$/m);
    const many = Array.from({ length: 20 }, (_, i) => ({ id: `R-made${i}00000000000000`.slice(0, 22), title: "Long title ".repeat(14), answered: 0, total: 30 }));
    assert.ok(brief({ rounds: many }).length <= BRIEF_MAX_CHARS);

    const log = readdirSync(join(s, "activity")).map((f) => readFileSync(join(s, "activity", f), "utf8")).join("\n");
    const rows = feedLogRows(log).filter((x) => x.ref === r.id);
    assert.deepEqual(rows.map((x) => [x.event, x.detail]).sort(), [["round.asked", "4"], ["round.sent", "1"], ["round.withdrawn", "4"]]);
    for (const row of rows) assert.deepEqual([row.type, row.title, row.href, row.about], ["review", "Reading list app", `/review/round/${r.id}`, { kind: "question", ref: r.id }]);
  }

  { // No folder yet is no round; a folder that is none is a fault
    const s = fresh();
    assert.deepEqual(readRounds(s), { rounds: [], unread: [] });
    mkdirSync(s, { recursive: true });
    writeFileSync(join(s, "decisions"), "");
    assert.throws(() => readRounds(s));
  }
  console.log("[rounds selftest] OK   asking, typing in two windows, sending, reading, discussing, withdrawing and damaged files");
} finally {
  rmSync(root, { recursive: true, force: true });
}
