// Rounds of questions: what is asked, typed, sent and read, and what is refused. Temp folders only.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs, { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { BRIEF_MAX_CHARS, briefRounds, buildBrief } from "./brief.ts";
import { busyBriefInput, seedBusyWorkspace } from "./brief-fixture.ts";
import { readDecisions } from "./decisions.ts";
import { feedLogRows } from "./feed.ts";
import { closedSince, countsOf, draftOf, holdsAnswer, isRoundOpen, lastDecided, nextOpen, stateOf, type DraftInput, type Round } from "./round-model.ts";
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

  { // Discuss with an answer beside it: only the note goes, and the answer stays for the decision, also when the file could not be tidied
    const s = fresh(), { id } = askRound(s, ASK), file = roundFile(s, id, ".draft"), text = "My own long words";
    typed(s, id, "3", { discuss: true, text, note: "Is it taken?" });
    typed(s, id, "2", { discuss: true, choices: ["C"] });
    typed(s, id, "1", { choices: ["B"] });
    sendAnswers(s, id, looked(s, id, "1"));
    typed(s, id, "1", { discuss: true, note: "Not sure any more" });
    const untidy = readFileSync(file, "utf8"), sent = sendAnswers(s, id, looked(s, id, "1", "2", "3"));
    assert.ok(!readFileSync(roundFile(s, id), "utf8").includes(text), "only the note was sent");
    const left = (from: string) => {
      writeFileSync(file, from);
      const drafts = readDrafts(s, id);
      return ["1", "2", "3"].map((x) => { const d = draftOf(q(getRound(s, id), x), drafts); return d && [d.choices ?? d.text, d.note, d.discuss, d.beside]; });
    };
    const tidy = readFileSync(file, "utf8"), [first, ...rest] = [["B"], undefined, undefined, true] as unknown[];
    assert.deepEqual(left(tidy), [[first, ...rest], [["C"], ...rest], [text, ...rest]]);
    assert.deepEqual(left(untidy).slice(1), left(tidy).slice(1), "the same without the tidying");
    writeFileSync(file, tidy);
    assert.deepEqual(countsOf(sent.questions, readDrafts(s, id)), { total: 4, answered: 0, discuss: 3, sent: 0, ready: 0 }, "it is no answer while the agent has not replied");
    refuses("refused", "empty", () => sendAnswers(s, id, looked(s, id, "3")));
    replyInRound(s, id, "3", "It is free.", "codex");
    assert.deepEqual([countsOf(getRound(s, id).questions, readDrafts(s, id)).ready, nextOpen(getRound(s, id), readDrafts(s, id))?.id], [1, "3"]);
    writeFileSync(file, untidy); // never tidied, and then decided
    const decided = sendAnswers(s, id, looked(s, id, "3"));
    assert.equal(q(decided, "3").answer!.text, text);
    writeFileSync(file, untidy);
    assert.equal(draftOf(q(decided, "3"), readDrafts(s, id)), null, "sent once, and not open again");
  }

  { // The note of a sent answer comes back with it, whatever the owner's wish to discuss says, tidied or not
    const s = fresh(), { id } = askRound(s, ASK), file = roundFile(s, id, ".draft");
    for (const x of ["1", "4"]) typed(s, id, x, { choices: ["B"], note: "Not on Sundays" });
    typed(s, id, "3", { text: "Shelf", note: "Short" });
    sendAnswers(s, id, looked(s, id, "1", "3", "4"));
    typed(s, id, "1", { discuss: true, note: "Why B?" });
    typed(s, id, "3", { discuss: true, note: "Short" });
    typed(s, id, "4", { discuss: true, choices: ["A"] });
    const untidy = JSON.parse(readFileSync(file, "utf8")), r = sendAnswers(s, id, looked(s, id, "1", "3", "4"));
    assert.deepEqual(["1", "3", "4"].map((x) => q(r, x).talk!.at(-1)!.text), ["Why B?", "Short", ""]);
    const left = (...ids: string[]) => ids.map((x) => { const d = draftOf(q(r, x), readDrafts(s, id))!; return [d.choices ?? d.text, d.note]; });
    assert.deepEqual(left("1", "3", "4"), [[["B"], "Not on Sundays"], ["Shelf", undefined], [["A"], "Not on Sundays"]]);
    untidy.drafts["1"] = { ...untidy.drafts["1"], choices: ["B"], answer_note: "Not on Sundays" }; // as it stands when only the tidying failed
    writeFileSync(file, JSON.stringify(untidy));
    assert.deepEqual(left("1"), [[["B"], "Not on Sundays"]]);
  }

  { // A wish to discuss in a round that was withdrawn meanwhile: refused, and the sent answer stays
    const s = fresh(), { id } = askRound(s, ASK);
    typed(s, id, "1", { choices: ["A"] });
    sendAnswers(s, id, looked(s, id, "1"));
    typed(s, id, "1", { discuss: true, note: "Wait" });
    typed(s, id, "4", { discuss: true });
    const early = looked(s, id, "1"), open = looked(s, id, "4");
    withdrawFromRound(s, id, { reason: "Plan changed", by: "agent" });
    refuses("refused", "withdrawn", () => sendAnswers(s, id, early));
    for (const look of [early, open]) assert.throws(() => sendAnswers(s, id, look), /The round was withdrawn, so nothing can be discussed any more, and nothing was sent\./);
    refuses("refused", "withdrawn", () => typed(s, id, "1", { discuss: true }));
    assert.deepEqual(q(getRound(s, id), "1").answer!.choices, ["A"]);
    typed(s, id, "1", { choices: ["B"] });
    assert.deepEqual(q(sendAnswers(s, id, looked(s, id, "1")), "1").answer!.choices, ["B"], "another answer is still possible until it is read");
  }

  { // An agent's message where nobody asked for one opens no discussion; reading a message changes nothing that the look shows
    const s = fresh(), { id } = askRound(s, ASK);
    replyInRound(s, id, "1", "By the way", "codex");
    const now = getRound(s, id);
    assert.deepEqual([stateOf(q(now, "1")), nextOpen(now, {})?.id, countsOf(now.questions, {}).discuss, takeRecommendations(s, id)], ["open", "1", 0, ["1", "2", "3"]]);
    typed(s, id, "4", { discuss: true, note: "Why?" });
    sendAnswers(s, id, looked(s, id, "4"));
    typed(s, id, "4", { choices: ["B"] });
    const look = looked(s, id, "4");
    readAnswers(s, id, "codex");
    assert.deepEqual(q(sendAnswers(s, id, look), "4").answer!.choices, ["B"]);
  }

  { // A round never grows so large that it can't be opened, and what agents write leaves room for the owner
    const s = fresh(), { id } = askRound(s, { ...ASK, questions: Array.from({ length: 30 }, () => ASK.questions[2]!) }), wide = "字".repeat(4000);
    let replies = 0;
    assert.throws(() => { for (;;) { replyInRound(s, id, String((replies % 30) + 1), wide, "codex"); replies++; } }, (e: unknown) => e instanceof RoundError && e.code === "full" && e.message.includes("5 MB"));
    assert.equal(getRound(s, id).questions.flatMap((x) => x.talk ?? []).length, replies);
    for (let i = 1; i <= 30; i++) saveDraft(s, id, String(i), null, { text: "字".repeat(5000), note: "字".repeat(2000) });
    sendAnswers(s, id, looked(s, id, ...Array.from({ length: 30 }, (_, i) => String(i + 1))));
    assert.ok(readAnswers(s, id, "codex").questions.every((x) => x.answer!.read), "all of it fits, and is read");

    const file = roundFile(s, askRound(s, ASK).id), own = JSON.parse(readFileSync(file, "utf8")) as Round;
    writeFileSync(file, JSON.stringify({ ...own, later: "x".repeat(7 * 1024 * 1024) }));
    typed(s, own.id, "1", { choices: ["A"] });
    const before = readFileSync(file, "utf8");
    assert.throws(() => sendAnswers(s, own.id, looked(s, own.id, "1")), (e: unknown) => e instanceof RoundError && e.code === "full" && e.message.includes("7 MB"));
    assert.deepEqual([readFileSync(file, "utf8") === before, readDrafts(s, own.id)["1"]!.choices], [true, ["A"]]);
  }

  { // As many messages as a question can hold: the refusal names it, and nothing is sent
    const s = fresh(), { id } = askRound(s, ASK);
    for (let i = 0; i < 40; i++) replyInRound(s, id, "4", "Again", "codex");
    assert.throws(() => replyInRound(s, id, "4", "Again", "codex"), /Question 4 has 40 messages/);
    typed(s, id, "1", { choices: ["A"] });
    typed(s, id, "4", { discuss: true, note: "Stop" });
    assert.throws(() => sendAnswers(s, id, looked(s, id, "1", "4")), /Question 4 has 40 messages/);
    assert.equal(q(getRound(s, id), "1").answer, undefined);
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

  { // The same for what is typed: at the top of the file, and in a draft that is typed on, taken, undone or left beside a discussion
    const s = fresh(), { id } = askRound(s, ASK), file = roundFile(s, id, ".draft");
    const read = () => JSON.parse(readFileSync(file, "utf8")) as { later?: object; drafts: Record<string, { later?: number }> };
    typed(s, id, "1", { choices: ["A"] });
    typed(s, id, "2", { note: "All of them" });
    typed(s, id, "3", { text: "Shelf", discuss: true });
    typed(s, id, "4", { choices: ["B"] });
    const was = read();
    writeFileSync(file, JSON.stringify({ ...was, later: { x: 1 }, drafts: Object.fromEntries(Object.entries(was.drafts).map(([k, d]) => [k, { ...d, later: Number(k) }])) }));
    const kept = (...ids: string[]) => assert.deepEqual([read().later, ids.map((x) => read().drafts[x]?.later)], [{ x: 1 }, ids.map(Number)]);
    typed(s, id, "1", { choices: ["B"] });
    kept("1", "2", "3", "4");
    assert.deepEqual(takeRecommendations(s, id), ["2"]);
    kept("1", "2", "3", "4");
    undoRecommendations(s, id);
    kept("1", "2", "3", "4");
    typed(s, id, "2", { discuss: true });
    const bare = read(), { discuss: _discuss, ...rest } = bare.drafts["2"] as { discuss?: boolean };
    writeFileSync(file, JSON.stringify({ ...bare, drafts: { ...bare.drafts, 2: rest } }));
    assert.deepEqual(takeRecommendations(s, id), ["2"]);
    undoRecommendations(s, id);
    kept("1", "2", "3", "4");
    assert.equal(holdsAnswer(readDrafts(s, id)["2"]!), false, "undone, and without a note only the later field is left");
    sendAnswers(s, id, looked(s, id, "3", "4"));
    kept("1", "2", "3");
    typed(s, id, "1", {});
    kept("2", "3");
  }

  { // What isn't an answer is refused, and what isn't a document under content/ isn't asked with
    const s = fresh(), { id } = askRound(s, ASK), draft = (input: unknown) => saveDraft(s, id, "1", null, input as DraftInput);
    for (const wrong of [{ note: 5 }, { choices: "A" }, { discuss: "yes" }, { answer: "A" }, null, "A"]) refuses("invalid", null, () => draft(wrong));
    assert.deepEqual(readDrafts(s, id), {});
    const beside = (path: string) => askRound(s, { ...ASK, questions: [{ ...ASK.questions[0], document: { path, title: "Costs" } }] });
    for (const path of ["../../.env", "content/../.env.md", "content/x/../../y.md", "/content/x.md", "content\\x.md", "C:/content/x.md", "content//x.md", "content/./x.md", "content/x.txt", "content/x\ny.md", "docs/x.md"]) refuses("invalid", null, () => beside(path));
    assert.equal(beside("content/missions/reading list/costs.md").questions[0]!.document!.path, "content/missions/reading list/costs.md");
    // The round's own document, by the same rule
    const about = (path: string) => askRound(s, { ...ASK, document: { path, title: "The plan" } });
    refuses("invalid", null, () => about("content/../.env.md"));
    assert.deepEqual(getRound(s, about("content/missions/reading list/plan.md").id).document, { path: "content/missions/reading list/plan.md", title: "The plan" });
    const spoiled = about("content/plan.md").id;
    fs.writeFileSync(roundFile(s, spoiled), JSON.stringify({ ...getRound(s, spoiled), document: "content/plan.md" }));
    refuses("damaged", null, () => getRound(s, spoiled));
  }

  { // A file the system keeps back isn't called damaged
    const s = fresh(), { id } = askRound(s, ASK), file = roundFile(s, id), read = fs.readFileSync;
    fs.readFileSync = ((path: string, ...rest: []) => {
      if (path === file) throw Object.assign(new Error(`EACCES: permission denied, open '${file}'`), { code: "EACCES" });
      return read(path, ...rest);
    }) as typeof read;
    syncBuiltinESMExports();
    try {
      refuses("unreadable", null, () => getRound(s, id));
      assert.deepEqual(readRounds(s), { rounds: [], unread: [{ id, reason: `.dodd/decisions/${id}.json can't be read. Check who may open it.` }] });
    } finally {
      fs.readFileSync = read;
      syncBuiltinESMExports();
    }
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
    // Every round is named with its number, however many wait and however full the day is.
    const many = Array.from({ length: 20 }, (_, i) => ({ id: `R-made${String(i).padStart(2, "0")}00000000000000`, title: "Long title ".repeat(14), answered: i, total: 30 }));
    const named = (text: string, rounds: typeof many) => {
      assert.ok(text.length <= BRIEF_MAX_CHARS, String(text.length));
      for (const x of rounds) assert.ok(new RegExp(`${x.id} [^\n]*?\\(${x.answered} of 30\\b`).test(text), `${x.id} is missing:\n${text}`);
    };
    const busy = mkdtempSync(join(tmpdir(), "dodd-rounds-busy-"));
    seedBusyWorkspace(join(busy, "content"), join(busy, ".dodd"));
    for (const count of [1, 3, 4, 5, 20]) {
      const rounds = many.slice(0, count);
      named(brief({ rounds }), rounds);
      for (const mode of ["dashboard", "files"] as const) named(buildBrief({ ...busyBriefInput(join(busy, "content"), join(busy, ".dodd"), mode), rounds }), rounds);
    }
    assert.match(brief({ rounds: many.slice(0, 5) }), /^- also: R-made03\w+ \(3 of 30\), R-made04\w+ \(4 of 30\)$/m, "the first few have their title, the others one line");
    const smallest = brief({ rounds: many, tasks: [], maxChars: 1000 });
    assert.match(smallest, /^- R-made00\w+ \(0 of 30\), R-made01/m, "also at the smallest size");
    named(smallest, many);
    rmSync(busy, { recursive: true, force: true });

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
