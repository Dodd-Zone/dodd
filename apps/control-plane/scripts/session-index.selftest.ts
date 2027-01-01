// Self-test for the search index over the sessions: the builder
// (scripts/sessions-index.cjs) as the child process it is, and the questions
// (lib/data/session-index.ts, lib/session-search.ts). Made-up transcripts only. Run in apps/control-plane:
//   node --import tsx scripts/session-index.selftest.ts

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mock } from "node:test";
import { fileURLToPath } from "node:url";
import { INDEX_VERSION, namedSessions, sessionIndex, type IndexFile } from "../lib/data/session-index";
import { excerptOf, matchQuery, searchTerms } from "../lib/session-search";

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), "sessions-index.cjs");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-session-index-"));
const home = path.join(tmp, "home");
fs.mkdirSync(home);
let made = 0;
const newDir = () => path.join(tmp, `index-${++made}`);

// ---- Made-up transcripts ----
const START = Date.parse("2026-12-20T08:00:00Z");
const minute = (m: number) => new Date(START + m * 60_000).toISOString();
const lines = (rows: object[]) => rows.map((r) => JSON.stringify(r) + "\n").join("");
const me = (m: number, text: string, extra: object = {}) => ({ type: "user", timestamp: minute(m), message: { role: "user", content: text }, ...extra });
const claude = (m: number, text: string, extra: object = {}) => ({ type: "assistant", timestamp: minute(m), message: { role: "assistant", content: [{ type: "text", text }] }, ...extra });
const codex = (m: number, role: string, text: string, extra: object = {}) => ({ type: "response_item", timestamp: minute(m), payload: { type: "message", role, content: [{ type: role === "assistant" ? "output_text" : "input_text", text }] }, ...extra });

function entry(name: string, extra: Partial<IndexFile> = {}): IndexFile {
  const file = path.join(home, `${name}.jsonl`);
  const st = fs.statSync(file);
  return { key: `claude:${name}`, tool: "claude", file, home, child: false, bytes: st.size, mtimeMs: st.mtimeMs, ...extra };
}
function put(name: string, text: string, extra: Partial<IndexFile> = {}): IndexFile {
  fs.writeFileSync(path.join(home, `${name}.jsonl`), text);
  return entry(name, extra);
}

/** One run of the builder. Its stdin stays open, as the dashboard keeps it, unless `closeEarly`. */
function build(dir: string, files: IndexFile[], extra: object = {}, closeEarly = false): Promise<{ code: number | null; said: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [SCRIPT], { stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
    let said = "";
    child.stdout.on("data", (d) => { said += String(d); });
    child.stdin.on("error", () => {});
    child.on("close", (code) => resolve({ code, said: said.trim() }));
    child.stdin.write(JSON.stringify({ dir, files, keep: [], version: INDEX_VERSION, ...extra }) + "\n");
    if (closeEarly) child.stdin.end();
  });
}
async function built(dir: string, files: IndexFile[], extra: object = {}) {
  assert.deepEqual(await build(dir, files, extra), { code: 0, said: "done" });
}

/** All that the index holds, by session, after its own check of words against texts. */
function dump(dir: string) {
  const db = new DatabaseSync(path.join(dir, "index.db"));
  try {
    db.exec("INSERT INTO words(words, rank) VALUES ('integrity-check', 1)");
    const texts = db.prepare("SELECT text FROM messages WHERE id >= ? * 16777216 AND id < (? + 1) * 16777216 ORDER BY id");
    return Object.fromEntries(db.prepare("SELECT * FROM sessions ORDER BY key").all().map((s) => [s.key, { done: s.done, active: s.active_ms, texts: texts.all(s.no, s.no).map((r) => r.text) }]));
  } finally {
    db.close();
  }
}
const textsOf = (dir: string, name: string) => dump(dir)[`claude:${name}`]?.texts;

/** How many messages of each session match what was typed. */
function find(dir: string, typed: string): Record<string, number> {
  const terms = searchTerms(typed);
  if (!terms.length) return {};
  const found = sessionIndex(dir, SCRIPT).read((view) => view.hits(matchQuery(terms)));
  assert.ok(found, `the index answers for ${JSON.stringify(typed)}`);
  return Object.fromEntries([...found].map(([key, hit]) => [key.split(":")[1], hit.matches]));
}
/** Whether any file of the index holds these bytes. */
const holds = (dir: string, text: string) => fs.readdirSync(dir).some((f) => fs.readFileSync(path.join(dir, f)).includes(text));

const CASES: [string, () => Promise<void>][] = [
  ["only what was said is indexed, in both tools", async () => {
    const a = put("said", lines([
      me(0, "<system-reminder>remindword</system-reminder>[T3 Code: the agent in T3 thread \"noteword\" sent this message, not the user.]\n\nPlease paint the heron"),
      me(1, "metaword", { isMeta: true }),
      { type: "assistant", timestamp: minute(1), message: { role: "assistant", content: [{ type: "thinking", thinking: "thinkword" }] } },
      { type: "assistant", timestamp: minute(1), message: { role: "assistant", content: [{ type: "tool_use", id: "t", name: "Bash", input: { command: "echo toolinword" } }] } },
      { type: "user", timestamp: minute(2), message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: "tooloutword" }] }, toolUseResult: { stdout: "stdoutword" } },
      me(2, "<local-command-stdout>echoword</local-command-stdout>"),
      me(2, "summaryword of what came before", { isCompactSummary: true }),
      claude(3, "sideword", { isSidechain: true }),
      claude(3, "errorword", { isApiErrorMessage: true }),
      { type: "queue-operation", timestamp: minute(3), content: "queueword" },
      claude(4, "The heron is painted."),
      // Two signs that end a line for JavaScript and not for JSON.
      me(5, "One more\u2028bittern\u2029please"),
    ]));
    const b = put("codexsaid", lines([
      { type: "session_meta", timestamp: minute(0), payload: { id: "x", base_instructions: { text: "baseword" } } },
      codex(0, "developer", "developerword"),
      codex(0, "user", "<environment_context>contextword</environment_context>"),
      codex(1, "user", "Please paint the stork"),
      { type: "response_item", timestamp: minute(1), payload: { type: "reasoning", summary: [{ text: "reasonword" }] } },
      { type: "response_item", timestamp: minute(1), payload: { type: "function_call", name: "shell", arguments: "callword" } },
      { type: "response_item", timestamp: minute(2), payload: { type: "function_call_output", output: "outputword" } },
      { type: "event_msg", timestamp: minute(2), payload: { type: "agent_message", message: "The stork is painted twice." } },
      codex(3, "assistant", "The stork is painted."),
    ]), { key: "codex:codexsaid", tool: "codex" });
    // A subagent's file: all its lines are sidechain lines.
    const c = put("agent-1", lines([me(0, "Count the feathers", { isSidechain: true }), claude(1, "There are ninety feathers", { isSidechain: true })]), { child: true });
    // A Codex subagent's file starts with a copy of its parent's history.
    const d = put("copied", lines([
      { type: "session_meta", ordinal: 0, timestamp: minute(0), payload: { id: "y", subagent_history_start_ordinal: 3 } },
      { type: "session_meta", ordinal: 1, timestamp: minute(0), payload: { id: "x" } },
      codex(0, "user", "copiedword from the parent", { ordinal: 2 }),
      codex(5, "user", "Look at the nest", { ordinal: 3 }),
    ]), { key: "codex:copied", tool: "codex", child: true });
    const dir = newDir();
    await built(dir, [a, b, c, d]);
    const all = dump(dir);
    assert.deepEqual(all["claude:said"].texts, ["Please paint the heron", "The heron is painted.", "One more\u2028bittern\u2029please"]);
    assert.deepEqual(all["codex:codexsaid"].texts, ["Please paint the stork", "The stork is painted."]);
    assert.deepEqual(all["claude:agent-1"].texts, ["Count the feathers", "There are ninety feathers"]);
    assert.deepEqual(all["codex:copied"].texts, ["Look at the nest"]);
    const source = [a, b, c, d].map((f) => fs.readFileSync(f.file, "utf8")).join("");
    for (const word of ["remindword", "noteword", "metaword", "thinkword", "toolinword", "tooloutword", "stdoutword", "echoword", "summaryword", "sideword", "errorword", "queueword", "baseword", "developerword", "contextword", "reasonword", "callword", "outputword", "copiedword"]) {
      assert.ok(source.includes(word), `${word} is in the made-up file`);
      assert.deepEqual(find(dir, word), {}, `${word} is not found`);
      assert.ok(!holds(dir, word), `${word} is not in the index files`);
    }
    assert.deepEqual(find(dir, "paint"), { said: 2, codexsaid: 2 });
    assert.ok(source.includes("\u2028bittern\u2029"), "the two signs stand unescaped in the file");
    assert.deepEqual(find(dir, "bittern please"), { said: 1 });
  }],

  ["the time spent leaves pauses over 30 minutes out", async () => {
    const dir = newDir();
    await built(dir, [put("time", lines([me(0, "one"), claude(10, "two"), me(40, "three"), me(71, "four"), claude(72, "five")])), put("timeless", lines([{ type: "user", message: { content: "no time here" } }]))]);
    assert.equal(dump(dir)["claude:time"].active, 41 * 60_000);
    assert.equal(dump(dir)["claude:timeless"].active, null);
  }],

  ["a run stopped at any point goes on without gaps or doubles", async () => {
    const many = (word: string, n: number) => lines(Array.from({ length: n }, (_, i) => (i % 2 ? claude : me)(i, `${word} number ${i} ${"filler ".repeat(20)}`)));
    const files = [put("long", many("plover", 400)), put("second", many("lapwing", 150)), put("third", many("dunlin", 3))];
    const small = { batchBytes: 4096 };
    const whole = newDir();
    await built(whole, files);
    const want = dump(whole);
    assert.equal(want["claude:long"].texts.length, 400);
    for (const stopAt of [1, 4, 12]) {
      const dir = newDir();
      assert.equal((await build(dir, files, { ...small, stopAt })).code, 9, `stopped before commit ${stopAt}`);
      const part = Object.values(dump(dir)).reduce((n, s) => n + s.texts.length, 0);
      assert.ok(stopAt === 1 ? part === 0 : part > 0 && part < 553, `${part} messages were saved before the stop at ${stopAt}`);
      // Stopped once more on the way, then to the end.
      assert.equal((await build(dir, files, { ...small, stopAt: 2 })).code, 9, `more than one commit was left after ${stopAt}`);
      await built(dir, files, small);
      assert.deepEqual(dump(dir), want, `the same content after a stop at ${stopAt}`);
    }
    // The dashboard is gone: stdin closes and the builder ends without its work.
    const gone = await build(newDir(), files, small, true);
    assert.deepEqual(gone, { code: 0, said: "" });
  }],

  ["a file that grows, waits, shrinks, is replaced or goes", async () => {
    const dir = newDir();
    const filler = Array.from({ length: 60 }, (_, i) => me(i, `old line ${i} ${"x".repeat(150)}`));
    const at = path.join(home, "change.jsonl");
    await built(dir, [put("change", lines([me(0, "first curlew"), ...filler]))]);
    assert.deepEqual(find(dir, "curlew"), { change: 1 });

    // Only the new end is read: a change in the middle of the part already read goes unseen.
    const grown = fs.readFileSync(at, "utf8").replace("old line 40 ", "new line 40 ");
    const half = JSON.stringify(me(61, "half a godwit"));
    await built(dir, [put("change", grown + lines([claude(60, "second curlew")]) + half.slice(0, 80))]);
    assert.deepEqual(find(dir, "curlew"), { change: 2 });
    assert.ok(textsOf(dir, "change").some((t) => String(t).startsWith("old line 40 ")), "the middle was not read again");
    assert.deepEqual(find(dir, "godwit"), {}, "half a line waits");
    fs.appendFileSync(at, half.slice(80) + "\n");
    await built(dir, [entry("change")]);
    assert.deepEqual(find(dir, "godwit"), { change: 1 });
    assert.equal(textsOf(dir, "change").length, 63);

    // Shorter, then the same length with other words, then another beginning.
    await built(dir, [put("change", lines([me(0, "first curlew")]))]);
    assert.deepEqual(textsOf(dir, "change"), ["first curlew"]);
    const before = fs.statSync(at);
    const same = put("change", lines([me(0, "first avocet")]));
    fs.utimesSync(at, before.atime, new Date(before.mtimeMs + 5000));
    assert.equal(same.bytes, before.size, "the replaced file has the same length");
    await built(dir, [entry("change")]);
    assert.deepEqual([find(dir, "curlew"), find(dir, "avocet")], [{}, { change: 1 }]);
    await built(dir, [put("change", lines([me(0, "another beginning"), me(1, "and a longer file than before")]))]);
    assert.deepEqual(textsOf(dir, "change"), ["another beginning", "and a longer file than before"]);

    // Gone, once from the list and once only from the disk.
    const stays = put("stays", lines([me(0, "here to stay")]));
    await built(dir, [stays]);
    assert.deepEqual(Object.keys(dump(dir)), ["claude:stays"]);
    fs.rmSync(stays.file);
    await built(dir, [stays]);
    assert.deepEqual(dump(dir), {});
  }],

  ["the text of a session that is gone is in no file of the index", async () => {
    const dir = newDir();
    const secret = put("secret", lines([me(0, "The zanzibarquokka sleeps in the northern warehouse"), ...Array.from({ length: 300 }, (_, i) => me(i, `zanzibarquokka report ${i} from the northern warehouse`))]));
    const other = put("other", lines(Array.from({ length: 300 }, (_, i) => me(i, `ordinary words ${i} about something else`))));
    await built(dir, [secret, other]);
    // The word index stores the end of a word on its own, so the end is looked for too.
    for (const text of ["northern warehouse", "zanzibarquokka", "barquokka"]) assert.ok(holds(dir, text), `${text} is there before`);
    fs.rmSync(secret.file);
    await built(dir, [other]);
    for (const text of ["northern warehouse", "zanzibarquokka", "barquokka", "quokka"]) assert.ok(!holds(dir, text), `${text} is gone`);
    assert.deepEqual(find(dir, "ordinary"), { other: 300 });
  }],

  ["a deleted text leaves the files also when a run was stopped, or somebody was reading", async () => {
    const dir = newDir();
    const gone = put("gone", lines(Array.from({ length: 200 }, (_, i) => me(i, `zanzibarquokka report ${i} from the northern warehouse`))));
    const other = put("rest", lines([me(0, "ordinary words")]));
    const passing = put("passing", lines([me(0, "a session of one moment")]));
    await built(dir, [gone, other]);
    // Stopped after the row is gone and before the journal is emptied: at the commit of the file that comes next.
    assert.equal((await build(dir, [other, passing], { stopAt: 1 })).code, 9);
    // Nothing else is to be done: the row is gone, and the one session left is known and unchanged.
    const index = sessionIndex(dir, SCRIPT);
    const known = index.read((v) => v.sessions());
    assert.ok(holds(dir, "barquokka"), "its text is still in a file");
    assert.deepEqual([...(known ?? [])].map(([key, s]) => [key, s.done, s.bytes, s.mtimeMs]), [["claude:rest", true, other.bytes, other.mtimeMs]]);
    index.update([other], [], known);
    assert.equal(index.building(), true, "the next question starts a builder");
    await idle(index);
    for (const text of ["northern warehouse", "zanzibarquokka", "barquokka", "quokka"]) assert.ok(!holds(dir, text), `${text} is gone`);
    index.update([other], [], index.read((v) => v.sessions()));
    assert.equal(index.building(), false, "and it is done with that");

    // Somebody reads while the text is removed: the journal can't be emptied, and the builder says so.
    await built(dir, [entry("gone"), other]);
    const reader = new DatabaseSync(path.join(dir, "index.db"), { readOnly: true });
    reader.exec("BEGIN");
    reader.prepare("SELECT count(*) FROM messages").get();
    assert.deepEqual(await build(dir, [other], { waitMs: 50 }), { code: 0, said: "uncleaned" });
    assert.ok(holds(dir, "barquokka"));
    reader.close();
    await built(dir, [other]);
    assert.ok(!holds(dir, "barquokka"));

    // The dashboard tries again, after a pause.
    const fake = path.join(tmp, "uncleaned-builder.cjs");
    fs.writeFileSync(fake, "process.stdin.once('data', () => process.stdout.write('uncleaned\\n', () => process.exit(0)));");
    const waiting = newDir();
    await build(waiting, [gone, other]);
    await build(waiting, [other, passing], { stopAt: 1 });
    const again = sessionIndex(waiting, fake);
    const ask = () => again.update([other], [], again.read((v) => v.sessions()));
    ask();
    await idle(again);
    ask();
    assert.deepEqual([again.building(), again.reason()], [false, null], "not at once, and the search works");
    const now = Date.now;
    const later = mock.method(Date, "now", () => now() + 61_000);
    try {
      ask();
      assert.equal(again.building(), true, "a minute later");
      await idle(again);
    } finally {
      later.mock.restore();
    }
  }],

  ["a message of a megabyte in one piece is stored in a moment", async () => {
    const dir = newDir();
    const long = put("long-word", lines([me(0, `${"ibis-".repeat(200_000)} TOKEN=abcdef123456 bunting`)]));
    const child = spawn(process.execPath, [SCRIPT], { stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
    const timer = setTimeout(() => child.kill(), 20_000);
    let said = "";
    child.stdout.on("data", (d) => { said += String(d); });
    child.stdin.write(JSON.stringify({ dir, files: [long], keep: [], version: INDEX_VERSION }) + "\n");
    await new Promise((resolve) => child.on("close", resolve));
    clearTimeout(timer);
    assert.equal(said.trim(), "done", "within 20 seconds");
    assert.deepEqual([find(dir, "bunting"), find(dir, "abcdef")], [{ "long-word": 1 }, {}]);
  }],

  ["a folder that can't be read now keeps its place", async () => {
    const dir = newDir();
    const away = put("away", lines([me(0, "far away")]), { home: path.join(tmp, "unplugged") });
    const near = put("near", lines([me(0, "near by")]));
    await built(dir, [away, near]);
    await built(dir, [near], { keep: [away.home] });
    assert.deepEqual(Object.keys(dump(dir)), ["claude:away", "claude:near"]);
    await built(dir, [near]);
    assert.deepEqual(Object.keys(dump(dir)), ["claude:near"]);
  }],

  ["the search takes text as text", async () => {
    const dir = newDir();
    await built(dir, [
      put("words", lines([
        me(0, 'He said "stop AND go" near foo-bar(baz) * NOT text:col ^x {a b} done ✅ Ünïcode'),
        me(1, "Привет, Ереван. Նոր Տարի Երևանում"),
        me(2, "Something else entirely"),
      ])),
    ]);
    const hits = (typed: string) => find(dir, typed).words ?? 0;
    const want: Record<string, number> = {
      stop: 1, STOP: 1, sto: 1, top: 0, "stop go": 1, "stop entirely": 0,
      '"': 0, '"stop': 1, 'stop"': 1, '""': 0, "*": 0, "sto*": 1, "-": 0, "-stop": 1, "stop -go": 1, AND: 1, "stop AND go": 1, OR: 0, NOT: 1, NEAR: 1, "NEAR(": 1,
      "foo-bar": 1, "foo-ba": 1, "foo bar": 1, "bar-foo": 0, "text:col": 1, "text:stop": 0, "^x": 1, "{a b}": 1, "(": 0, "'": 0, "\\": 0, "\0stop": 1, "%": 0, "'; DROP TABLE words; --": 0,
      "✅": 1, "🦩": 0, "\ud83e": 0, e: 1, x: 1, z: 0, unicode: 1, "ünïcode": 1,
      "привет": 1, "ПРИВ": 1, "ереван": 1, "նոր": 1, "ՆՈՐ": 1, "տար": 1, "երևան": 1,
      ["long ".repeat(500)]: 0,
    };
    assert.deepEqual(Object.fromEntries(Object.keys(want).map((typed) => [typed, hits(typed)])), want);
    assert.deepEqual(searchTerms(' " * - '), [], "signs alone ask for nothing");
    // A session's name is searched by the same rules as a message.
    const name = textsOf(dir, "words")!.join("\n");
    const byName = (typed: string) => (searchTerms(typed).length ? namedSessions([["claude:words", name]], matchQuery(searchTerms(typed))).size : 0);
    // Except for words of two messages, which are one name here.
    const asName = { ...want, "stop entirely": 1 };
    assert.deepEqual(Object.fromEntries(Object.keys(asName).map((typed) => [typed, byName(typed)])), asName);
  }],

  ["a short piece shows the newest hit, and no secret", async () => {
    const dir = newDir();
    await built(dir, [put("piece", lines([me(0, "an older tern"), me(1, `${"before ".repeat(40)}the newest tern\nflew ${"after ".repeat(80)}`), me(2, "no bird")]))]);
    const piece = sessionIndex(dir, SCRIPT).read((v) => { const h = v.hits(matchQuery(["tern"])).get("claude:piece"); return { n: h?.matches, text: excerptOf(v.text(h?.newest ?? -1), ["tern"]) }; });
    assert.equal(piece?.n, 2);
    assert.match(piece?.text ?? "", /^…before .*the newest tern flew after .*…$/);
    assert.ok((piece?.text.length ?? 999) < 230);
    const key = `ghp_${"a1B2".repeat(9)}`;
    assert.ok(!excerptOf(`the tern uses ${key} and API_KEY=hunter2hunter2`, ["tern"]).match(/a1B2|hunter2/));
    assert.equal(excerptOf("eastern tern", ["tern"]), "eastern tern");
  }],

  ["a secret is masked before it is stored", async () => {
    const dir = newDir();
    const key = `ghp_${"a1B2".repeat(9)}`;
    const told = put("told", lines([me(0, "The bunting uses this key"), me(1, `Here it is: ${key} for the bunting`), claude(2, `I put API_KEY=hunter2hunter2 into the bunting's settings`)]));
    // Read in pieces, with the first cut in the middle of the key.
    const cut = fs.readFileSync(told.file, "utf8").indexOf(key) + 12;
    for (const batchBytes of [undefined, cut]) {
      await built(dir, [told], { batchBytes, rebuild: true });
      assert.deepEqual(textsOf(dir, "told"), ["The bunting uses this key", "Here it is: ••• for the bunting", "I put API_KEY=••• into the bunting's settings"]);
      assert.deepEqual(find(dir, "bunting"), { told: 3 });
      for (const typed of [key, key.slice(0, 12), "ghp", "g ghp_a", "a1B2", "hunter2hunter2", "hunt"]) assert.deepEqual(find(dir, typed), {}, `${typed} is not found`);
      const bytes = Buffer.concat(fs.readdirSync(dir).map((f) => fs.readFileSync(path.join(dir, f)))).toString("latin1").toLowerCase();
      assert.ok(bytes.includes("bunting"), "the index files are the ones read here");
      for (const part of ["ghp_", "a1b2", "hunter2"]) assert.ok(!bytes.includes(part), `${part} is not in the index files`);
    }
    // An index built with another mask is not used, and built again although no session changed.
    assert.equal(
      createHash("sha256").update(["../lib/mask-secrets.mjs", "../../../packages/core-lib/src/mask-secrets.mjs", "../../../packages/core-lib/src/token-shapes.mjs"].map((f) => fs.readFileSync(path.join(path.dirname(SCRIPT), f), "utf8").replaceAll("\r\n", "\n")).join("")).digest("hex").slice(0, 16),
      "f0acc0596b1d07cf",
      "the mask changed: raise INDEX_VERSION (lib/data/session-index.ts) when it masks anything else than before, then write the new value here",
    );
    const db = new DatabaseSync(path.join(dir, "index.db"));
    db.exec(`PRAGMA user_version = ${INDEX_VERSION - 1}`);
    db.close();
    const index = sessionIndex(dir, SCRIPT);
    const known = index.read((v) => v.sessions());
    assert.equal(known, null, "an index of another version answers nothing");
    index.update([told], [], known);
    await idle(index);
    assert.deepEqual([index.reason(), find(dir, "bunting")], [null, { told: 3 }]);
  }],

  ["the builder has a lower priority from its start", async () => {
    const { PRIORITY_NORMAL, PRIORITY_BELOW_NORMAL } = os.constants.priority;
    // A child starts with the priority of its parent, so this process must have the normal one for the check to say anything.
    const before = os.getPriority();
    try { os.setPriority(PRIORITY_NORMAL); } catch { /* started with a lower one, and not allowed to raise it */ }
    const child = spawn(process.execPath, [SCRIPT], { stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
    const plain = spawn(process.execPath, ["-e", "process.stdin.resume()"], { stdio: ["pipe", "ignore", "inherit"], windowsHide: true });
    const closed = Promise.all([child, plain].map((c) => new Promise((resolve) => c.on("close", resolve))));
    try {
      const own = os.getPriority();
      // It has no job yet, so it is waiting while it is asked.
      for (let i = 0; os.getPriority(child.pid!) < PRIORITY_BELOW_NORMAL; i++) {
        assert.ok(i < 400, `the builder's priority is ${os.getPriority(child.pid!)}`);
        await new Promise((r) => setTimeout(r, 25));
      }
      assert.equal(os.getPriority(plain.pid!), own, "another child keeps the priority of this process");
      if (own >= PRIORITY_BELOW_NORMAL) console.log("   this process has a lower priority itself, so the check proves nothing here");
    } finally {
      child.stdin.end();
      plain.stdin.end();
      await closed;
      try { os.setPriority(before); } catch { /* it stays normal */ }
    }
  }],

  ["a question while the index is written, and one before it is complete", async () => {
    const dir = newDir();
    const files = Array.from({ length: 8 }, (_, i) => put(`part${i}`, lines([me(0, `sanderling ${i}`)])));
    assert.equal((await build(dir, files, { stopAt: 4 })).code, 9);
    const partly = sessionIndex(dir, SCRIPT).read((v) => [...v.sessions().values()].filter((s) => s.done).length);
    assert.equal(partly, 3, "three of eight are searched");
    assert.equal(Object.keys(find(dir, "sanderling")).length, 3);

    const writer = new DatabaseSync(path.join(dir, "index.db"));
    writer.exec("BEGIN IMMEDIATE; INSERT INTO messages (id, text) VALUES (1, 'sanderling'); INSERT INTO words (rowid, text) VALUES (1, 'sanderling')");
    assert.equal(Object.keys(find(dir, "sanderling")).length, 3, "answered from the state before");
    writer.exec("ROLLBACK");
    writer.close();

    // Through the dashboard's side: it starts the builder, and does not wait for it.
    const index = sessionIndex(dir, SCRIPT);
    const known = () => index.read((v) => v.sessions());
    index.update(files, [], known());
    assert.equal(index.building(), true);
    assert.equal(Object.keys(find(dir, "sanderling")).length >= 3, true);
    await idle(index);
    assert.equal(Object.keys(find(dir, "sanderling")).length, 8);
    index.update(files, [], known());
    assert.equal(index.building(), false, "nothing changed, nothing starts");
    index.update(files.slice(1), [], known());
    assert.equal(index.building(), true, "a session that is gone is a change");
    await idle(index);
    assert.equal(Object.keys(find(dir, "sanderling")).length, 7);
  }],

  ["one builder at a time", async () => {
    const dir = newDir();
    fs.mkdirSync(dir);
    const files = [put("one", lines([me(0, "only one")]))];
    const other = new DatabaseSync(path.join(dir, "builder.db"));
    other.exec("BEGIN EXCLUSIVE");
    assert.deepEqual(await build(dir, files), { code: 0, said: "busy" });
    assert.ok(!fs.existsSync(path.join(dir, "index.db")), "the second one touched nothing");
    const index = sessionIndex(dir, SCRIPT);
    index.update(files, [], null);
    for (let i = 0; runningHere(dir); i++) {
      assert.ok(i < 400, "the second builder ends by itself");
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.equal(index.building(), true, "another dashboard's builder counts as building");
    assert.equal(index.reason(), null);
    other.close();
    await built(dir, files);
  }],

  ["what goes wrong is named, and a damaged index is built again", async () => {
    const files = [put("fine", lines(Array.from({ length: 200 }, (_, i) => me(i, `knot number ${i} ${"some more words here ".repeat(10)}`))))];
    const full = newDir();
    assert.deepEqual(await build(full, files, { maxPages: 16 }), { code: 0, said: "full" });
    await built(full, files);
    assert.deepEqual(find(full, "knot"), { fine: 200 }, "it goes on when there is room again");

    const fake = path.join(tmp, "fake-builder.cjs");
    fs.writeFileSync(fake, "process.stdin.once('data', () => process.stdout.write('full\\n', () => process.exit(0)));");
    const stuck = sessionIndex(newDir(), fake);
    stuck.update(files, [], null);
    await idle(stuck);
    assert.equal(stuck.reason(), "The disk is full, so the search index can't be written.");
    stuck.update(files, [], null);
    assert.equal(stuck.building(), false, "not again at once");

    const blocked = newDir();
    fs.writeFileSync(blocked, "a file where the folder should be");
    const cannot = sessionIndex(blocked, SCRIPT);
    cannot.update(files, [], null);
    await idle(cannot);
    assert.match(cannot.reason() ?? "", /can't be written/);
    assert.ok(!cannot.reason()?.includes(tmp));
    const now = Date.now;
    try {
      Date.now = () => now() + 61_000;
      cannot.update(files, [], null);
    } finally {
      Date.now = now;
    }
    assert.deepEqual([cannot.building(), cannot.reason()], [true, "The search index can't be written. It is being tried again."], "a minute later");
    await idle(cannot);
    assert.equal(cannot.reason(), "The search index can't be written.");

    for (const [name, spoil] of [
      ["not a database", (file: string) => fs.writeFileSync(file, "x".repeat(20_000))],
      ["damaged inside", (file: string) => { const b = fs.readFileSync(file); b.fill(0x5a, 4096, b.length); fs.writeFileSync(file, b); }],
    ] as const) {
      const dir = newDir();
      await built(dir, files);
      spoil(path.join(dir, "index.db"));
      const index = sessionIndex(dir, SCRIPT);
      assert.equal(index.read((v) => { v.sessions(); return v.hits(matchQuery(["knot"])); }), null, name);
      assert.match(index.reason() ?? "", /damaged/, name);
      index.update(files, [], null);
      await idle(index);
      assert.equal(index.reason(), null, name);
      assert.deepEqual(find(dir, "knot"), { fine: 200 }, name);
      // The builder alone notices it too.
      spoil(path.join(dir, "index.db"));
      await built(dir, files);
      assert.deepEqual(find(dir, "knot"), { fine: 200 }, name);
    }

    const real = process.getBuiltinModule;
    const without = mock.method(process, "getBuiltinModule", (id: string) => (id === "node:sqlite" ? undefined : real.call(process, id)));
    try {
      const none = sessionIndex(full, SCRIPT);
      assert.equal(none.read(() => 1), null);
      assert.match(none.reason() ?? "", /no full-text search/);
      none.update(files, [], null);
      assert.equal(none.building(), false);
    } finally {
      without.mock.restore();
    }
  }],
];

const runningHere = (dir: string) => ((globalThis as Record<symbol, unknown>)[Symbol.for("dodd.sessionIndex.builders")] as Map<string, { running: boolean }>).get(dir)?.running === true;
async function idle(index: { building(): boolean }) {
  for (let i = 0; index.building(); i++) {
    assert.ok(i < 400, "the builder ends");
    await new Promise((r) => setTimeout(r, 25));
  }
}

async function main() {
  try {
    for (const [name, test] of CASES) {
      await test();
      console.log(`ok ${name}`);
    }
    console.log(`session index: ${CASES.length} cases passed`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
