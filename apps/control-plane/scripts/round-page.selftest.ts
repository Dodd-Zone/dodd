// What the page of a round keeps while somebody types (components/review/round/keeper.ts), and its words. No browser, no server.
import assert from "node:assert/strict";
import { documentId, draftOf, type Round, type RoundDrafts } from "@dodd/tasks/round-model";
import { Keeper, type Answer, type Store } from "../components/review/round/keeper";
import { atWords, changedWords, dismissWords, groupsOf, isKept, lookWords, sentWords, statusOf, wholeWords } from "../components/review/round/words";
import type { RoundState } from "../lib/data/rounds";

const AT = "2026-12-24T10:32:00.000Z", CLOCK = { now: "2026-12-24T12:00:00.000Z", timeZone: "UTC" };
const OPTIONS = [{ label: "A" }, { label: "B" }];
const round = (): Round => ({ schema: 1, id: "R-abcdef", title: "T", settles: "S", agent: "claude-code", asked_by: { kind: "session", ref: "s" }, created: AT, questions: [
  { id: "1", section: "X", question: "One?", kind: "one", options: OPTIONS }, { id: "2", section: "Y", question: "Two?", kind: "text" }, { id: "3", section: "X", question: "Three?", kind: "one", options: OPTIONS }] });

/** A dashboard with one round, and as many windows as a test wants. `down`: it doesn't answer; `lost`: it writes, and the answer is lost. */
function dashboard() {
  const drafts: RoundDrafts = {}, self = { drafts, down: false, lost: false, calls: [] as string[], hold: null as Promise<void> | null };
  let n = 0;
  const state = (): RoundState => ({ round: round(), drafts: structuredClone(drafts), looks: {}, stamp: String(++n).padStart(6, "0") });
  const window = (store: Store = { read: () => null, write: () => {} }) => new Keeper(state(), async (path, body): Promise<Answer> => {
    const { question, expected, input } = body as { question: string; expected: string | null; input: object };
    self.calls.push(`${path} ${question} ${JSON.stringify(input)}`);
    if (self.hold) await self.hold;
    if (self.down) return null;
    if ((drafts[question]?.key ?? null) !== expected) return { ok: false, error: "changed", refused: [{ question, why: "changed" }], state: state() };
    if (Object.keys(input).length) drafts[question] = { key: `k${++n}`, ...input };
    else delete drafts[question];
    return self.lost ? null : { ok: true, state: state() };
  }, store);
  return { self, state, window };
}
const text = (k: Keeper, q: string) => k.drafts()[q]?.text;

async function main() {
  { // typing on while an answer is on its way: nothing is lost, and the last letters arrive
    const { self, window } = dashboard(), k = window();
    let go!: () => void;
    self.hold = new Promise((r) => { go = r; });
    k.edit("2", { text: "Sh" });
    k.edit("2", { text: "Shelf" }, 5);
    assert.equal(text(k, "2"), "Shelf");
    go(); self.hold = null;
    assert.equal(await k.settle(), true);
    assert.deepEqual([self.drafts["2"]?.text, k.now().typed], ["Shelf", {}]);
  }
  { // typed on, and the answer to the first letters comes: the rest stays, and is saved over them and not beside them
    const { self, window } = dashboard(), k = window(), quiet = () => new Promise((r) => setTimeout(r, 5));
    let go!: () => void;
    self.hold = new Promise((r) => { go = r; });
    k.edit("2", { text: "Sh" });
    await quiet();
    k.edit("2", { text: "Shelf" });
    await quiet();
    assert.equal(self.calls.length, 1, "one at a time");
    k.edit("2", { text: "Shelves" }, 300);
    go(); self.hold = null;
    await quiet();
    assert.equal(text(k, "2"), "Shelves");
    assert.equal(await k.settle(), true);
    assert.equal(self.drafts["2"]?.text, "Shelves");
  }
  { // two answers on their way, the older one comes last
    const { state, self } = dashboard(), old = state();
    self.drafts["2"] = { key: "k", text: "Shelf" };
    const answers = [state(), old], k = new Keeper(old, async () => ({ ok: true, state: answers.shift()! }), { read: () => null, write: () => {} });
    await k.act("take");
    await k.act("undo");
    assert.equal(text(k, "2"), "Shelf");
  }
  { // the round is withdrawn while a wish to discuss a sent answer is typed: the question says why that isn't saved; a changed answer still is
    const now = (closed: boolean, own = false): RoundState => { const r = round(); r.questions[0]!.answer = { choices: ["A"], at: AT, by: "me" }; if (closed) r.withdrawn = { at: AT, by: "agent", reason: "Done" }; if (own) r.questions[0]!.withdrawn = { at: AT, by: "agent", reason: "Done" }; return { round: r, drafts: {}, looks: {}, stamp: closed ? "2" : "1" }; };
    for (const own of [false, true]) {
      const k = new Keeper(now(false), async (_path, body) => ((body as { input: { discuss?: boolean } }).input.discuss ? { ok: false, error: "The round was withdrawn.", refused: [{ question: "1", why: "withdrawn" }], state: now(true, own) } : { ok: true, state: now(true) }), { read: () => null, write: () => {} });
      k.edit("1", { discuss: true, note: "Why?" });
      assert.equal(await k.settle(), own, own ? "a question that is closed itself holds nothing up" : "it isn't saved, and the look doesn't open as if it were");
      assert.deepEqual([k.now().typed["1"]?.problem, k.now().typed["1"]?.why], own ? ["closed", undefined] : ["failed", "The round was withdrawn."]);
      assert.equal(k.drafts()["1"]?.note, "Why?", "what was typed stays");
      if (!own) { k.edit("1", { choices: ["B"] }); assert.equal(await k.settle(), true); }
    }
  }
  { // two windows
    const { self, window, state } = dashboard(), a = window(), b = window();
    a.edit("2", { text: "Mine" });
    await a.settle();
    b.edit("2", { text: "Other" });
    assert.equal(await b.settle(), false);
    assert.deepEqual([b.now().typed["2"]?.problem, text(b, "2"), self.drafts["2"]?.text], ["changed", "Other", "Mine"], "neither is lost");
    b.edit("2", { text: "Other!" });
    assert.equal(b.now().typed["2"]?.problem, "changed", "typing on doesn't choose");
    b.keepMine("2");
    await b.settle();
    assert.equal(self.drafts["2"]?.text, "Other!");
    a.take(state());
    assert.equal(text(a, "2"), "Other!", "the first window sees it");
    b.edit("1", { choices: ["A"] }); a.edit("1", { choices: ["A"] });
    assert.deepEqual([await a.settle(), await b.settle()], [true, true], "the same answer twice is no conflict");
    a.edit("1", { choices: ["B"] }); await a.settle();
    b.edit("1", {}); await b.settle();
    b.takeOther("1");
    assert.deepEqual(b.drafts()["1"]?.choices, ["B"]);
  }
  { // the dashboard is away, the page is loaded again, and it comes back
    const { self, window, state } = dashboard();
    let kept: string | null = null;
    const store: Store = { read: () => kept, write: (t) => { kept = t; } }, k = window(store);
    self.down = true;
    k.edit("2", { text: "Shelf" });
    assert.equal(await k.settle(), false);
    assert.equal(k.now().typed["2"]?.problem, "away");
    const again = window(store);
    again.restore();
    assert.equal(text(again, "2"), "Shelf");
    await again.settle();
    self.down = false;
    again.take(state());
    await new Promise((r) => setTimeout(r, 5));
    assert.deepEqual([self.drafts["2"]?.text, kept], ["Shelf", null], "by itself, as soon as it answers");
    self.lost = true;
    again.edit("2", { text: "Shelves" });
    await again.settle();
    self.lost = false;
    assert.equal(await again.settle(), true, "it had arrived, only the answer was lost: nothing to choose");
  }
  { // an older reading changes nothing; leaving sends what still waits
    const { self, window, state } = dashboard(), old = state(), k = window();
    k.edit("2", { text: "Shelf" });
    await k.settle();
    k.take(old);
    assert.equal(text(k, "2"), "Shelf");
    k.edit("2", { text: "Late" }, 60_000);
    k.leave();
    await Promise.resolve();
    assert.match(self.calls.at(-1)!, /Late/);
  }
  { // left for another page while the first letters are on their way: the rest follows them, and no other window is made up
    const { self, window } = dashboard(), k = window(), quiet = () => new Promise((r) => setTimeout(r, 5));
    let go!: () => void;
    self.hold = new Promise((r) => { go = r; });
    k.edit("2", { text: "Sh" });
    await quiet();
    k.edit("2", { text: "Shelf" }, 60_000);
    k.leave(true);
    await quiet();
    assert.equal(self.calls.length, 1, "one at a time");
    go(); self.hold = null;
    assert.equal(await k.settle(), true);
    assert.deepEqual([self.drafts["2"]?.text, k.now().typed], ["Shelf", {}]);
    // The window is closed while the rest still waits: it is sent at once, for there is no later.
    self.hold = new Promise((r) => { go = r; });
    k.edit("2", { text: "Shelves" });
    await quiet();
    k.edit("2", { text: "Shelves, two" }, 60_000);
    k.leave(true);
    await quiet();
    const before = self.calls.length;
    k.leave();
    await quiet();
    assert.equal(self.calls.length, before + 1, "not behind the save on its way");
    assert.match(self.calls.at(-1)!, /Shelves, two/);
    go(); self.hold = null;
  }
  { // the answer to a press is lost: the round itself says whether it was done
    const first: RoundState = { round: round(), drafts: { 1: { key: "k1", choices: ["A"] }, 2: { key: "k2", text: "x", discuss: true } }, looks: {}, stamp: "1" };
    const sent = structuredClone(first), looked = { 1: "a", 2: "b" };
    Object.assign(sent, { drafts: {}, stamp: "2" });
    Object.assign(sent.round.questions[0]!, { sent_key: "k1", answer: { choices: ["A"], at: AT, by: "me" } });
    Object.assign(sent.round.questions[1]!, { sent_key: "k2", talk: [{ by: "me", text: "", at: AT }] });
    const press = async (answer: Answer, there: RoundState | null, what = "send") => {
      const k = new Keeper(first, async (path) => (path === "record" ? there && { ok: true, state: there } : answer), { read: () => null, write: () => {} });
      return { said: await k.act(what, what === "send" ? { looked, confirmed: true } : {}, first), now: k.now().state };
    };
    const lost = await press(null, sent);
    assert.deepEqual([lost.said?.ok, lost.now], [true, sent], "sent, and the page shows it");
    const half = structuredClone(sent);
    half.round.questions[1]!.sent_key = "older";
    const not = await press(null, half);
    assert.deepEqual([not.said?.ok, not.now], [false, half], "never said to be sent when one of them isn't");
    assert.match(not.said!.error!, /isn't done yet: try it again/);
    assert.equal((await press(null, null)).said, null, "nothing can be read: it stays unknown");
    assert.equal((await press({ ok: false, code: "refused", error: "Changed.", state: sent }, null)).said?.ok, true, "pressed again after it had arrived");
    assert.equal((await press({ ok: false, code: "refused", error: "Changed.", state: first }, null)).said?.error, "Changed.", "a refusal stays one");
    assert.equal((await press({ ok: false, error: "An error (502)." }, sent)).said?.ok, true, "an error of the way there");
    const gone = structuredClone(first);
    gone.round.withdrawn = { at: AT, reason: "x", by: "me" };
    assert.deepEqual([(await press(null, gone, "dismiss")).said?.ok, (await press(null, first, "dismiss")).said?.ok], [true, false]);
    const taken = structuredClone(first);
    taken.drafts[3] = { key: "k3", choices: ["B"], taken: true };
    assert.deepEqual([(await press(null, first, "undo")).said?.ok, (await press(null, taken, "undo")).said?.ok], [true, false]);
    const open = structuredClone(first);
    open.round.questions[2]!.options![1] = { label: "B", recommended: true };
    assert.deepEqual([(await press(null, { ...open, drafts: taken.drafts }, "take")).said?.ok, (await press(null, open, "take")).said?.ok], [true, false]);
  }
  { // an answer beside a wish to discuss that was sent: kept, and not called answered before the reply
    const q = round().questions[0]!, drafts: RoundDrafts = { 1: { key: "k1", choices: ["A"], note: "Why?", discuss: true } };
    Object.assign(q, { sent_key: "k1", talk: [{ by: "me", text: "Why?", at: AT }] });
    assert.deepEqual([isKept(q, draftOf(q, drafts)), statusOf(q, draftOf(q, drafts), CLOCK).label], [true, "Sent, to discuss"]);
    q.talk!.push({ by: "agent", text: "So.", at: AT });
    assert.deepEqual([isKept(q, draftOf(q, drafts)), statusOf(q, draftOf(q, drafts), CLOCK).label], [false, "Answered before the reply"]);
  }
  { // what somebody gives up or looks up is shown whole
    const plain = { choices: ["A"] }, noted = { choices: ["A"], note: "not before May" };
    assert.equal(changedWords(plain, noted, undefined), "Another window changed this answer. Yours: “A”. The other: “A”, with the note “not before May”.");
    assert.match(changedWords(plain, { choices: ["B"], discuss: true, note: "Why?" }, undefined), /The other: “B”, with the note “Why\?”, to discuss before deciding\.$/);
    assert.match(changedWords(noted, null, { choices: ["B"], note: "Now" }), /Yours: “A”, with the note “not before May”\. The other: “B”, with the note “Now”, already sent\.$/);
    assert.match(changedWords({}, null, undefined), /Yours: empty\. The other: empty\.$/);
    assert.deepEqual([wholeWords(noted), wholeWords({ note: "Only this" }), wholeWords(null)], ["“A”, with the note “not before May”", "the note “Only this”", ""]);
  }
  { // before a round is dismissed: what is filled in and doesn't go out any more
    const r = round();
    r.questions[0]!.answer = { choices: ["A"], at: AT, by: "me" };
    const change = { 1: { key: "a", choices: ["B"] } };
    assert.equal(dismissWords(r, change), "Dismiss this round? The open questions close without an answer. What you sent stays.", "a changed answer can still be sent");
    assert.match(dismissWords(r, { ...change, 2: { key: "b", text: "x" } }), /answer\. 1 of them is filled in but not sent, and won't go out\. What/);
    assert.match(dismissWords(r, { 2: { key: "b", text: "x" }, 3: { key: "c", discuss: true } }), /2 of them are filled in/);
  }
  { // words
    const r = round(), draft = { 1: { key: "a", choices: ["A"], taken: true }, 2: { key: "b", discuss: true, note: "Why?" } };
    assert.deepEqual(lookWords(r, draft), { goes: "1 answer and 1 to discuss for Claude Code", rest: "1 stays here until you answer it.", send: "Send 2 of 3" });
    assert.equal(lookWords(r, { 1: { key: "a", choices: ["A"] } }).rest, "2 stay here until you answer them.");
    assert.deepEqual(groupsOf(r.questions).map((g) => [g.name, g.questions.map((q) => q.id)]), [["X", ["1", "3"]], ["Y", ["2"]]]);
    assert.equal(sentWords(r, CLOCK), null);
    r.questions[0]!.answer = { choices: ["A"], at: AT, by: "me" };
    assert.equal(sentWords(r, CLOCK), "You sent 1 of 3 at 10:32. Claude Code reads it when its session goes on; Dodd can't wake it. The other 2 stay here for you.");
    r.questions[0]!.answer.read = { at: CLOCK.now, by: "claude-code" };
    assert.match(sentWords(r, CLOCK)!, /Claude Code read it at 12:00\. The other 2/);
    r.questions[1]!.answer = { text: "x", at: CLOCK.now, by: "me" };
    assert.match(sentWords(r, CLOCK)!, /^You sent 2 of 3, the last at 12:00\. .* The other one stays/);
    assert.equal(atWords("2026-12-22T08:05:00.000Z", CLOCK), "22 Dec 08:05");
    assert.equal(documentId("content/missions/x/costs.md"), "missions/x/costs.md");
    for (const bad of ["C:/x.md", "/etc/x.md", "content/../.env.md", "content/a/../../x.md", "content\\x.md", "content/x.html", "https://example.org/x.md", "modules/x.md"]) assert.equal(documentId(bad), null, bad);
  }
  console.log("round-page: ok");
}
void main();
