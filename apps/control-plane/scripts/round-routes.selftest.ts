// @selftest react-server
// The routes of a round of questions (app/api/rounds) and its row in Review, over a made-up workspace:
//   - only a press on the dashboard's own page answers, sends or dismisses; anything else gets 403 and writes nothing;
//   - sending and dismissing also need the page's yes; what is refused comes back with the round as it is now;
//   - a damaged or newer file is named and never written over; the round is one item, counted once.
//
//   node --conditions=react-server --import tsx scripts/round-routes.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";

const ws = fs.mkdtempSync(path.join(tmpdir(), "dodd-round-routes-"));
Object.assign(process.env, { DODD_HOME: ws, DODD_SCHEDULER: "0" });
for (const key of ["DODD_TRUSTED_HOSTS", "DODD_ALLOW_REMOTE_WRITES", "DODD_STAGING", "DODD_WORKSPACE"]) delete process.env[key];
fs.mkdirSync(path.join(ws, "content", "tasks"), { recursive: true });
fs.writeFileSync(path.join(ws, "content", "tasks", "settings.yaml"), "projects:\n  - { key: ORBIT, name: Orbit app }\n");

const HOST = "127.0.0.1:38472";
const PAGE = { host: HOST, origin: `http://${HOST}`, "sec-fetch-site": "same-origin", "content-type": "application/json" };
const OTHERS: Record<string, Record<string, string>> = {
  "a script": { host: HOST, "content-type": "application/json" },
  "another site": { ...PAGE, origin: "http://example.org", "sec-fetch-site": "cross-site" },
  "a page on another port": { ...PAGE, origin: "http://127.0.0.1:5173", "sec-fetch-site": "same-site" },
  "a frame without an origin": { ...PAGE, origin: "null", "sec-fetch-site": "cross-site" },
  "a name that isn't trusted": { ...PAGE, host: "evil.example", origin: "http://evil.example" },
};
const ROUND = {
  title: "Reading list app", settles: "What is built first.", project: "ORBIT", asked_by: { kind: "session" as const, ref: "s-1" },
  questions: [
    { question: "Where does it run?", kind: "one" as const, options: [{ label: "A", recommended: true }, { label: "B" }] },
    { question: "What is it called?", kind: "text" as const },
    { question: "What do you see first?", kind: "one" as const, options: [{ label: "A" }, { label: "B" }] },
  ],
};

async function main() {
  // Next's bundler gives a server file this part of next/navigation; plain Node would load the browser's.
  registerHooks({ resolve: (name, context, next) => next(name === "next/navigation" ? "next/dist/client/components/navigation.react-server.js" : name, context) });
  const state = path.join(ws, ".dodd"), { askRound, getRound, readAnswers, roundFile } = await import("@dodd/tasks/rounds");
  const routes = Object.fromEntries(await Promise.all(["draft", "take", "undo", "send", "dismiss"].map(async (n) => [n, ((await import(`../app/api/rounds/${n}/route`)) as { POST: (r: Request) => Promise<Response> }).POST]))) as Record<string, (r: Request) => Promise<Response>>;
  const { loadRound } = await import("../lib/pages/rounds"), { loadReviewQueue } = await import("../lib/data/review-queue"), { renamedItem } = await import("../lib/pages/review-links");
  const post = async (name: string, body: object, headers: Record<string, string> = PAGE) => {
    const res = await routes[name]!(new Request(`http://${HOST}/api/rounds/${name}`, { method: "POST", headers, body: JSON.stringify(body) }));
    return { status: res.status, body: (await res.json()) as any };
  };
  const files = () => fs.readdirSync(path.join(state, "decisions")).filter((f) => f.endsWith(".json")).sort().map((f) => `${f} ${fs.readFileSync(path.join(state, "decisions", f), "utf8")}`).join("\n");
  const id = askRound(state, ROUND, "claude-code").id;

  // ---- who may press
  const looks = (await loadRound(`round:${id}`)).looks;
  const bodies: Record<string, object> = { draft: { id, question: "1", expected: null, input: { choices: ["B"] } }, take: { id }, undo: { id }, send: { id, looked: { 1: looks["1"] }, confirmed: true }, dismiss: { id, confirmed: true } };
  const before = files();
  for (const [who, headers] of Object.entries(OTHERS)) for (const [name, body] of Object.entries(bodies)) {
    const res = await post(name, body, headers);
    assert.deepEqual([res.status, res.body.code], [403, "browser-only"], `${name} from ${who}`);
  }
  assert.equal(files(), before, "and nothing was written");

  // ---- typing, taking, sending
  const one = await post("draft", bodies.draft!);
  assert.deepEqual([one.status, one.body.drafts["1"].choices], [200, ["B"]]);
  const late = await post("draft", { ...bodies.draft, input: { choices: ["A"] } });
  assert.deepEqual([late.status, late.body.refused[0].why, late.body.state.drafts["1"].choices], [409, "changed", ["B"]], "a second window doesn't write over the first, and learns what is there");
  assert.equal((await post("draft", { ...bodies.draft, input: { choices: ["Z"] } })).status, 400);
  assert.deepEqual(Object.keys((await post("take", { id })).body.drafts), ["1"], "an answer is no gap");
  const now = one.body.looks;
  for (const body of [{ id, looked: { 1: now["1"] } }, { id, looked: { 1: now["1"] }, confirmed: false }]) assert.equal((await post("send", body)).status, 400, "without the page's yes");
  assert.equal(getRound(state, id).questions[0]!.answer, undefined);
  const old = await post("send", { id, looked: { 1: looks["1"] }, confirmed: true });
  assert.deepEqual([old.status, old.body.refused[0].why, old.body.state.round.id], [409, "changed", id], "not what the look showed");

  // ---- one item in Review
  const item = async () => { const q = await loadReviewQueue(); return { q, item: q.items.find((i) => i.id === `round:${id}`)! }; };
  const first = await item();
  assert.deepEqual([first.q.count, first.item.state, first.item.page, first.item.project, first.item.actions.length], [1, { word: "1 of 3 answered", role: "active" }, `/review/round/${id}`, "ORBIT", 0]);
  assert.equal(first.item.note, "3 questions. The next open one: What is it called?");
  assert.equal(renamedItem(new URLSearchParams({ item: `round:${id}` })), `/review/round/${id}`);

  const sent = await post("send", { id, looked: { 1: now["1"] }, confirmed: true });
  assert.deepEqual([sent.status, sent.body.round.questions[0].answer.choices, sent.body.round.questions[0].answer.by, sent.body.drafts], [200, ["B"], "me", {}]);
  readAnswers(state, id, "claude-code");
  const read = await post("draft", { id, question: "1", expected: null, input: { choices: ["A"] } });
  assert.deepEqual([read.status, read.body.refused[0].why], [409, "read"]);

  // ---- damaged, newer, missing
  const file = roundFile(state, id), good = fs.readFileSync(file, "utf8"), draft = roundFile(state, id, ".draft");
  for (const [text, words] of [["{ \"schema\": 1, ", /is damaged/], [good.replace("\"schema\": 1", "\"schema\": 9"), /newer Dodd/]] as const) {
    fs.writeFileSync(file, text);
    const view = await loadRound(`round:${id}`);
    assert.match(view.error!.reason, words);
    assert.ok(view.error!.reason.includes(`${id}.json`) && !view.error!.reason.includes(ws), "named, without a path of this computer");
    const { q } = await item();
    assert.ok(q.unread.some((u) => u.source === "round" && words.test(u.reason)) && q.partial, "the list says it, and its number is at least");
    for (const [name, body] of Object.entries(bodies)) assert.equal((await post(name, body)).status, 500, name);
    assert.equal(fs.readFileSync(file, "utf8"), text, "and it isn't written over");
  }
  fs.writeFileSync(file, good);
  fs.writeFileSync(draft, "[");
  assert.match((await loadRound(`round:${id}`)).error!.reason, /only what you typed/);
  assert.equal((await item()).item.state.role, "warn", "its row stays, and says it");
  assert.equal((await post("take", { id })).status, 500);
  assert.equal(fs.readFileSync(draft, "utf8"), "[");
  fs.rmSync(draft);
  assert.equal((await loadRound("round:R-nothing0")).missing, true);
  for (const bad of ["../../x", "R-..", "Q-port00"]) assert.equal((await loadRound(bad)).missing, true, bad);

  // ---- the document beside a question: only what is under content/, by its real path
  const { loadRoundDocument } = await import("../lib/pages/round-document");
  const at = (rel: string, text: string) => { const f = path.join(ws, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };
  at("content/missions/x/costs.md", "# Costs\n\nFive a month.");
  at("content/reports/costs.md", "# Reports\n\nTen a month.");
  at("content/docs/setup.md", "# Mine\n\nWritten by the owner.");
  const outside = at("outside/secret.md", "# Outside\n\nNot for this page.");
  const shelf = await loadRoundDocument("missions/x/costs.md"), beside = await loadRoundDocument("reports/costs.md");
  assert.ok(/Five a month/.test(String(shelf.html)) && shelf.inLibrary, JSON.stringify(shelf.error));
  assert.ok(/Ten a month/.test(String(beside.html)) && !beside.inLibrary, "one that the Library doesn't have is there, without a link to it");
  for (const own of ["modules/x/README.md", "packs/x/README.md"]) {
    at(`content/${own}`, "# Own\n\nKept here.");
    const view = await loadRoundDocument(own);
    assert.ok(/Kept here/.test(String(view.html)) && !view.inLibrary, `${own}: the Library would open Dodd's own`);
  }
  assert.match(String((await loadRoundDocument("docs/setup.md")).html), /Written by the owner/, "never Dodd's own docs of the same name");
  for (const none of ["CLAUDE.md", "README.md", "docs/architecture.md", "missions/x", "missions/none.md", "missions/../reports/costs.md", "../outside/secret.md", "reports/costs.txt", ""]) assert.equal((await loadRoundDocument(none)).missing, true, none);
  const codeRoot = path.resolve(import.meta.dirname, "..", "..", "..");
  // Folders are linked: Windows lets everybody do that.
  fs.symlinkSync(path.dirname(outside), path.join(ws, "content", "reports", "away"), "junction");
  fs.symlinkSync(path.join(codeRoot, "docs"), path.join(ws, "content", "missions", "code"), "junction");
  for (const out of ["reports/away/secret.md", "missions/code/setup.md"]) {
    const view = await loadRoundDocument(out);
    assert.ok(view.error && !("html" in view && view.html) && /leads out of the folder content/.test(view.error.reason), `${out}: ${JSON.stringify(view)}`);
    assert.ok(!view.error.reason.includes(ws), "without a path of this computer");
  }

  // ---- dismissed
  assert.equal((await post("dismiss", { id })).status, 400, "without the page's yes");
  const gone = await post("dismiss", { id, confirmed: true });
  assert.deepEqual([gone.body.round.withdrawn.by, gone.body.round.questions[0].answer.choices, gone.body.round.questions[1].withdrawn.by], ["me", ["B"], "me"], "what was sent stays");
  assert.equal((await loadReviewQueue()).count, 0);
  console.log("round-routes: ok");
}

main().finally(() => {
  // Windows keeps the open database of the lock until the program ends.
  try { fs.rmSync(ws, { recursive: true, force: true }); } catch { /* the system clears its temporary folder */ }
});
