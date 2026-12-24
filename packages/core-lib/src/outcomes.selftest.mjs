// Self-test for the shareable outcome contract.
//   node packages/core-lib/src/outcomes.selftest.mjs
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import fsMod from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  OUTCOME_LIMITS, OUTCOME_MAX_BYTES, OUTCOME_SCHEMA, OutcomeError, buildOutcome, outcomePath, parseOutcome, pendingOutcomes, publishOutcome, readOutcome, reconcileOutcomes, renderOutcome, shortText, storeFolder,
} from "./outcomes.mjs";
import { APP_TOKEN, besideToken, leftOf, unmasked } from "./fixtures/app-token.mjs";
import { shownSecrets } from "./fixtures/secret-texts.mjs";

let n = 0;
const ok = (c, m) => { n += 1; assert.ok(c, m); };
const eq = (a, b, m) => { n += 1; assert.deepEqual(a, b, m); };
const throwsCode = (fn, code) => { n += 1; assert.throws(fn, (e) => e instanceof OutcomeError && e.code === code, code); };

const base = { store: "decision", id: "Q-abc123", seq: 1, effect: "answered", at: "2026-12-13T10:00:00.000Z", subject: "job nightly-digest", summary: "Ship it? -> yes" };
const root = mkdtempSync(join(process.env.DODD_TEST_TMP ? process.env.DODD_TEST_TMP : tmpdir(), "dodd-outcomes-"));
const fresh = () => {
  const ws = mkdtempSync(join(root, "ws-"));
  mkdirSync(join(ws, "content"));
  return ws;
};

// Contract: validation, redaction, bounds.
const built = buildOutcome(base);
eq(built, { schema: OUTCOME_SCHEMA, ...base }, "a well-formed input is kept as is");
eq(buildOutcome(built), built, "building is idempotent, so a retry renders the same bytes");
for (const bad of ["../x", "a/b", "a\\b", "", ".hidden", "x".repeat(81), "nul", "con.txt", "trail."]) throwsCode(() => buildOutcome({ ...base, id: bad }), "id");
throwsCode(() => buildOutcome({ ...base, store: "task" }), "store");
throwsCode(() => buildOutcome({ ...base, seq: -1 }), "seq");
throwsCode(() => buildOutcome({ ...base, seq: 1.5 }), "seq");
throwsCode(() => buildOutcome({ ...base, effect: "Answered!" }), "effect");
throwsCode(() => buildOutcome({ ...base, at: "yesterday" }), "at");
throwsCode(() => buildOutcome({ ...base, summary: "  " }), "text");
const token = `ghp_${"a1".repeat(20)}`;
const winHome = ["C:", "Users", "someone"].join("\\");
const dirty = buildOutcome({ ...base, subject: `line one\nline two ${token}`, summary: `password=hunter2secret and ${winHome}\\notes\\a.txt ${"x".repeat(400)}` });
ok(!/[\r\n]/.test(dirty.subject + dirty.summary), "text is a single line");
ok(!dirty.subject.includes(token) && dirty.subject.includes("[redacted:token-github]"), "token shapes are redacted");
ok(!dirty.summary.includes("hunter2secret") && dirty.summary.includes("password=[redacted]"), "credential-named values are redacted");
ok(!/someone/.test(dirty.summary), "another user's home folder is replaced");
ok(Array.from(dirty.summary).length <= OUTCOME_LIMITS.summary && dirty.summary.endsWith("…"), "summary is bounded");
const cut = buildOutcome({ ...base, summary: `${"y".repeat(OUTCOME_LIMITS.summary - 20)} ${token}` });
ok(!cut.summary.includes("ghp_"), "a token near the cut is redacted before cutting, not left as a prefix");
const pem = (word) => ["-----", word, " RSA PRIVATE ", "KEY-----"].join("");
ok(buildOutcome({ ...base, summary: `${pem("BEGIN")}\nMIIabc\n${pem("END")}` }).summary === "[redacted:private-key]", "a private key body goes");

// Render and parse.
const text = renderOutcome(built);
ok(text.startsWith("---\nschema: \"dodd.outcome/1\"\n") && text.endsWith("---\n\nShip it? -> yes\n"), "frontmatter then the summary");
eq(parseOutcome(text), built, "parse inverts render");
eq(parseOutcome(text.replace(/\n/g, "\r\n")), built, "CRLF checkouts still parse");
ok(parseOutcome(text.replace("dodd.outcome/1", "dodd.outcome/2")) === null, "another schema is not read");
ok(parseOutcome(text.replace("seq: 1", "seq: one")) === null, "a bad field is not read");
ok(parseOutcome("hello") === null && parseOutcome("") === null, "plain text is not an outcome");
ok(outcomePath("lesson", "cand-1") === "content/outcomes/lesson/cand-1.md", "path is store then identity");

// Publish: create, retry, update, conflict.
const ws = fresh();
const r1 = publishOutcome(ws, base);
eq([r1.status, r1.path], ["created", "content/outcomes/decision/q-abc123.md"], "first publish creates");
const file = join(ws, "content", "outcomes", "decision", "q-abc123.md");
ok(readFileSync(file, "utf8") === text, "the file holds the rendered bytes");
eq(publishOutcome(ws, base).status, "same", "a retry is a no-op");
eq(readdirSync(join(ws, "content", "outcomes", "decision")), ["q-abc123.md"], "no duplicate and no temp files");
eq(publishOutcome(ws, { ...base, seq: 0, summary: "Ship it? -> no" }).status, "conflict", "a lower seq never replaces");
eq(publishOutcome(ws, { ...base, summary: "Ship it? -> no" }).status, "conflict", "the same seq with other bytes never replaces");
ok(readFileSync(file, "utf8") === text, "a conflict leaves the existing file untouched");
const r2 = publishOutcome(ws, { ...base, seq: 2, summary: "Ship it? -> no" });
eq(r2.status, "updated", "a higher seq replaces atomically");
eq(readOutcome(ws, "decision", "Q-abc123").outcome.summary, "Ship it? -> no", "readOutcome sees the new state");
eq(readdirSync(join(ws, "content", "outcomes", "decision")), ["q-abc123.md"], "an update leaves no temp file");

// An unreadable or foreign file is kept, and reported, not overwritten.
const ws2 = fresh();
mkdirSync(join(ws2, "content", "outcomes", "knowledge"), { recursive: true });
writeFileSync(join(ws2, "content", "outcomes", "knowledge", "ku-1.md"), "# my own notes\n");
eq(publishOutcome(ws2, { ...base, store: "knowledge", id: "KU-1", effect: "applied" }).status, "conflict", "a file that is not an outcome is not replaced");
eq(readFileSync(join(ws2, "content", "outcomes", "knowledge", "ku-1.md"), "utf8"), "# my own notes\n", "its bytes are intact");
eq(readOutcome(ws2, "knowledge", "KU-1").state, "invalid", "and reads as invalid");
eq(readOutcome(ws2, "knowledge", "KU-2").state, "absent", "a missing identity reads as absent");

// Where it will not write.
const noContent = mkdtempSync(join(root, "bare-"));
eq(publishOutcome(noContent, base).status, "unavailable", "no content/ folder: not created");
ok(!readdirSync(noContent).length, "nothing was created in a folder that is not a workspace");
const ws3 = fresh();
const outside = mkdtempSync(join(root, "outside-"));
let linked = true;
try {
  symlinkSync(outside, join(ws3, "content", "outcomes"), "junction");
} catch {
  linked = false; // links are not permitted here (unprivileged Windows without junction support)
}
if (linked) {
  eq(publishOutcome(ws3, base).status, "unavailable", "a linked outcomes folder is never followed");
  eq(readOutcome(ws3, "decision", "Q-abc123").state, "invalid", "nor is it read through");
  eq(storeFolder(ws3, "decision").state, "invalid", "storeFolder reports the link");
  ok(!readdirSync(outside).length, "nothing was written through the link");
}
const ws4 = fresh();
writeFileSync(join(ws4, "content", "outcomes"), "a file where the folder belongs");
eq(publishOutcome(ws4, base).status, "unavailable", "a file where a folder belongs is refused");

// Two processes, one identity, different bytes: exactly one wins and the file is never partial.
const ws5 = fresh();
const worker = join(root, "worker.mjs");
const moduleUrl = new URL("./outcomes.mjs", import.meta.url).href;
writeFileSync(worker, [
  `import { publishOutcome } from ${JSON.stringify(moduleUrl)};`,
  "const [ws, summary] = process.argv.slice(2);",
  `process.stdout.write(publishOutcome(ws, { ...${JSON.stringify(base)}, summary }).status);`,
].join("\n"));
const race = (summary) => new Promise((resolve) => {
  let out = "";
  const child = spawn(process.execPath, [worker, ws5, summary], { stdio: ["ignore", "pipe", "inherit"] });
  child.stdout.on("data", (d) => { out += d; });
  child.on("close", () => resolve(out));
});
const statuses = (await Promise.all(["Ship it? -> alpha", "Ship it? -> beta", "Ship it? -> gamma"].map(race))).sort();
eq(statuses.filter((s) => s === "created").length, 1, "exactly one process created the file");
ok(statuses.every((s) => s === "created" || s === "conflict"), "the others saw a conflict");
const winner = readOutcome(ws5, "decision", "Q-abc123");
ok(winner.state === "present" && /alpha|beta|gamma/.test(winner.outcome.summary), "the surviving file is whole");
eq(readdirSync(join(ws5, "content", "outcomes", "decision")), ["q-abc123.md"], "the race left no temp files");

// Masks: every shape a council reproduced, plus the generic rules of the leak scan.
{
  const masked = (text, ...bad) => {
    const out = shortText(text, 400);
    for (const b of bad) ok(!out.includes(b), `${JSON.stringify(text.slice(0, 40))} still shows ${b}`);
    return out;
  };
  masked(["D:", "work", "secret-project", "notes.txt"].join("\\"), "secret-project");
  masked("open \\\\fileserver\\finance\\q3.xlsx now", "fileserver", "finance");
  masked("under /srv/customers/acme/data and /etc/shadow", "customers", "shadow");
  masked("write to ~/private/diary.md", "diary");
  masked("mail " + ["alex.person", "example-corp.com"].join("@") + " about it", "alex.person", "example-corp");
  masked("Authorization: Bearer abcdef1234567890xyz", "abcdef1234567890xyz");
  masked("key " + ["sk", "live", "51H8abcDEF12345678"].join("_"), "51H8abc");
  masked("key AIza" + "SyD-9tSrke72PouQMnMX-a7eZSW0jkFMBWY", "AIzaSy", "9tSrke72");
  masked("jwt " + ["eyJhbGciOiJIUzI1NiJ9", "eyJzdWIiOiIxMjM0NTY3ODkwIn0", "SflKxwRJSMeKKF2QT4fwpM"].join("."), "eyJhbGci");
  masked("slack " + ["xoxb", "123456789012", "abcdefghijkl"].join("-"), "xoxb-");
  masked("aws " + ["AKIA", "IOSFODNN7EXAMPLE"].join(""), "AKIAIOSF");
  masked("Authorization: Bearer abc123xy", "abc123xy");
  masked("Authorization: Basic dXNlcjpwYXNz", "dXNlcjpwYXNz");
  masked("GET https://api.example.org/v1?token=abc123xyz&x=1", "abc123xyz");
  masked("https://h.example.org/p?x=1&api_key=SECRETVALUE9", "SECRETVALUE9");
  masked("pwd=hunter22opensesame", "hunter22opensesame");
  masked(["glpat", "a1b2c3d4e5f6g7h8i9j0"].join("-"), "a1b2c3d4e5f6");
  masked(["npm", "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8"].join("_"), "a1B2c3D4e5F6");
  masked("bot" + ["123456789", "AAH" + "x".repeat(32)].join(":"), "AAHxxxx");
  masked(["whsec", "a1B2c3D4e5F6g7H8"].join("_"), "a1B2c3D4");
  masked('{"password": "Hunter2passw0rd"}', "Hunter2passw0rd");
  masked('{"api_key": "AbCdEf123456xyz"}', "AbCdEf123456");
  masked("{'token': 'zq81mnop5555'}", "zq81mnop5555");
  masked('{"authorization": "Bearer abc123xy"}', "abc123xy");
  masked("pass\u200bword: hunter2opensesame", "hunter2opensesame");
  masked("pass\ufe0fword=hunter2opensesame and tok\u034Fen=xyz987abcdef", "hunter2opensesame", "xyz987abcdef");
  masked("pass\u3164word=hunter2opensesame and pass\u180Bword: qq77wwee88", "hunter2opensesame", "qq77wwee88");
  masked("the password is hunter2opensesame", "hunter2opensesame");
  masked("password：hunter2opensesame", "hunter2opensesame");
  masked("secret = hunter2opensesame", "hunter2opensesame");
  masked("connect " + ["https://admin:pw12345", "db.example.org/x"].join("@") + " and " + ["postgres", "://u:pw12345@h/db"].join(""), "pw12345", "admin:");
  masked("token ghp_" + "a1".repeat(10) + "\u200b" + "b2".repeat(10), "ghp_", "b2b2b2");
  masked("long token " + "q9".repeat(20), "q9q9q9q9q9");
  masked("full-width ｓｋ-ant-" + "a1b2".repeat(8), "a1b2a1b2");
  eq(shownSecrets((text) => shortText(text, 5000)), [], "none of the spellings of the shared masker leaves a value");
  ok(shortText("password: a b\nThe next line stays.", 100) === "password: [redacted] The next line stays.", "a value goes to the end of its own line");
  eq(unmasked((text) => shortText(text, 5000)), [], "no piece of a GitHub app token is left, in any place or at any cut");
  for (let max = 10; max < 160; max++) eq(leftOf(APP_TOKEN, shortText(`gave ${APP_TOKEN} back`, max)), [], `nor when the text is cut to ${max} characters`);
  for (const [name, text] of besideToken(APP_TOKEN)) ok(!shortText(text, 5000).includes("hunter"), `a value joined to a token goes with it: ${name}`);
  ok(shortText(`gave ${APP_TOKEN} back`, 100) === "gave [redacted:token-github] back", "one mask for the whole token, the words around it stay");
  ok(shortText("Ship it to the beta group?", 100) === "Ship it to the beta group?", "ordinary text is untouched");
  ok(shortText("see https://example.org/docs/page", 100) === "see https://example.org/docs/page", "a plain URL is untouched");
  process.env.LEAK_SCAN_DENYLIST = "Project Nightingale\n# comment";
  ok(!shortText("about project nightingale", 100).toLowerCase().includes("nightingale"), "a private denylist term is masked");
  delete process.env.LEAK_SCAN_DENYLIST;
}

// Case-folded names, the private marker, reconcile, temp files and links.
{
  const wc = fresh();
  eq(publishOutcome(wc, { ...base, id: "Q-MixedCase" }).path, "content/outcomes/decision/q-mixedcase.md", "the file name is the id in lower case");
  eq([publishOutcome(wc, { ...base, id: "q-mixedcase" }).status, readdirSync(join(wc, "content", "outcomes", "decision")).length], ["conflict", 1], "ids that differ by case are one file: the second is a conflict, not a twin");
  ok(readFileSync(join(wc, "content", "outcomes", ".gitignore"), "utf8").includes(".*.tmp"), "the outcomes folder ignores temp files");

  // Nothing to write into yet: the intent is kept in private state; reconcile finishes it.
  const wp = mkdtempSync(join(root, "pending-"));
  mkdirSync(join(wp, ".dodd"));
  eq(publishOutcome(wp, base).status, "unavailable", "no content folder: unavailable");
  eq(pendingOutcomes(wp).length, 1, "and the intent is kept in private state");
  eq(reconcileOutcomes(wp), { pending: 1, settled: 0, remaining: 1 }, "reconcile with nowhere to write settles nothing");
  mkdirSync(join(wp, "content"));
  eq(reconcileOutcomes(wp), { pending: 1, settled: 1, remaining: 0 }, "once content exists, reconcile publishes it");
  eq(readOutcome(wp, "decision", "Q-abc123").state, "present", "and the outcome is there");
  eq(pendingOutcomes(wp), [], "with no marker left");
  const wn = mkdtempSync(join(root, "nostate-"));
  publishOutcome(wn, base);
  ok(!existsSync(join(wn, ".dodd")), "a checkout with no private state is not given one");
  const wq = fresh();
  mkdirSync(join(wq, ".dodd"));
  publishOutcome(wq, base);
  eq(pendingOutcomes(wq), [], "a settled publish leaves no marker");

  // Torn copy of its own text (a crash without hard links) is finished; a foreign file is not.
  const wt = fresh();
  const tornDir = join(wt, "content", "outcomes", "decision");
  mkdirSync(tornDir, { recursive: true });
  writeFileSync(join(tornDir, "q-abc123.md"), renderOutcome(buildOutcome(base)).slice(0, 60));
  eq(publishOutcome(wt, base).status, "updated", "a torn copy of the same text is replaced");
  eq(readOutcome(wt, "decision", "Q-abc123").state, "present", "and reads whole");
  writeFileSync(join(tornDir, "q-abc123.md"), "");
  eq(publishOutcome(wt, base).status, "updated", "an empty file is finished the same way");

  // Stale temp files are swept, and git ignores them.
  const stale = join(tornDir, ".deadbeef0000.tmp");
  writeFileSync(stale, "x");
  const old = new Date(Date.now() - 3600_000);
  utimesSync(stale, old, old);
  const fresh1 = join(tornDir, ".cafe00000000.tmp");
  writeFileSync(fresh1, "x");
  publishOutcome(wt, { ...base, id: "Q-other" });
  ok(!existsSync(stale) && existsSync(fresh1), "a stale temp file is swept, a recent one is left");
  spawnSync("git", ["init", "-q"], { cwd: wt });
  const gitStatus = spawnSync("git", ["status", "--porcelain", "-uall"], { cwd: wt, encoding: "utf8" });
  // Git refuses a repository on a volume with no owner information (exFAT: "dubious ownership"); that says nothing about outcomes.
  if (gitStatus.status === 0) ok(!/\.tmp/.test(gitStatus.stdout) && /q-other\.md/.test(gitStatus.stdout), "git ignores temp files and sees the outcomes");

  // A link is never followed, and a large file is not read.
  const wl = fresh();
  const dirL = join(wl, "content", "outcomes", "decision");
  mkdirSync(dirL, { recursive: true });
  const target = join(root, "elsewhere.md");
  writeFileSync(target, renderOutcome(buildOutcome(base)));
  let linkOk = true;
  try { symlinkSync(target, join(dirL, "q-abc123.md"), "file"); } catch { linkOk = false; }
  if (linkOk) {
    eq(readOutcome(wl, "decision", "Q-abc123").state, "invalid", "a linked outcome file reads as invalid");
    eq(publishOutcome(wl, base).status, "conflict", "and is not replaced or followed");
    ok(readFileSync(target, "utf8") === renderOutcome(buildOutcome(base)), "its target is untouched");
  }
  writeFileSync(join(dirL, "q-big.md"), "x".repeat(OUTCOME_MAX_BYTES + 1));
  eq(readOutcome(wl, "decision", "q-big").state, "invalid", "a file over the size cap is not read");
}

// The exclusive create is what stops two writers from both creating a name. Deterministic: another
// writer's file appears between this writer finding the name free and creating it; ours must lose
// (and must not overwrite theirs).
{
  const wx = fresh();
  const theirs = buildOutcome({ ...base, seq: 5, summary: "Ship it? -> theirs" });
  const dirX = join(wx, "content", "outcomes", "decision");
  const raced = publishOutcome(wx, { ...base, seq: 1, summary: "Ship it? -> ours" }, {
    beforeCreate: (file) => { mkdirSync(dirX, { recursive: true }); writeFileSync(file, renderOutcome(theirs)); },
  });
  eq(raced.status, "conflict", "a writer that lost the race is told so");
  ok(readFileSync(join(dirX, "q-abc123.md"), "utf8") === renderOutcome(theirs), "and does not overwrite the winner's file");
  const wy = fresh();
  const same = publishOutcome(wy, base, { beforeCreate: (file) => { mkdirSync(join(wy, "content", "outcomes", "decision"), { recursive: true }); writeFileSync(file, renderOutcome(buildOutcome(base))); } });
  eq(same.status, "same", "a racing writer of the same bytes is a no-op");
  const wz = fresh();
  const higher = publishOutcome(wz, { ...base, seq: 9, summary: "Ship it? -> later" }, { beforeCreate: (file) => { mkdirSync(join(wz, "content", "outcomes", "decision"), { recursive: true }); writeFileSync(file, renderOutcome(buildOutcome({ ...base, seq: 2 }))); } });
  eq(higher.status, "updated", "a later state replaces the one that won the race");
}

// A file system that cannot hard-link (exFAT reports EISDIR, others EPERM or ENOSYS) gets an exclusive copy.
{
  const realLink = fsMod.linkSync;
  for (const code of ["EISDIR", "EPERM", "ENOSYS", "EACCES"]) {
    const wf = fresh();
    fsMod.linkSync = () => { throw Object.assign(new Error("no hard links"), { code }); };
    syncBuiltinESMExports();
    try {
      eq(publishOutcome(wf, base).status, "created", `a link refused with ${code} falls back to an exclusive copy`);
      eq(publishOutcome(wf, base).status, "same", "and a retry is a no-op");
    } finally {
      fsMod.linkSync = realLink;
      syncBuiltinESMExports();
    }
  }
}

// Concurrent replacements keep the highest sequence.
{
  const wr = fresh();
  publishOutcome(wr, { ...base, seq: 1 });
  const worker2 = join(root, "worker2.mjs");
  writeFileSync(worker2, [
    `import { publishOutcome } from ${JSON.stringify(moduleUrl)};`,
    "const [ws, seq] = process.argv.slice(2);",
    `process.stdout.write(publishOutcome(ws, { ...${JSON.stringify(base)}, seq: Number(seq), summary: "Ship it? -> r" + seq }).status);`,
  ].join("\n"));
  const runSeq = (seq) => new Promise((resolve) => {
    let out = "";
    const child = spawn(process.execPath, [worker2, wr, String(seq)], { stdio: ["ignore", "pipe", "inherit"] });
    child.stdout.on("data", (d) => { out += d; });
    child.on("close", () => resolve(out));
  });
  await Promise.all(Array.from({ length: 12 }, (_, i) => runSeq(i + 2)));
  const final = readOutcome(wr, "decision", "Q-abc123").outcome;
  eq(final.seq, 13, "twelve racing replacements end on the highest sequence");
  eq(readdirSync(join(wr, "content", "outcomes", "decision")).filter((n) => n.endsWith(".tmp")), [], "and leave no temp or lock file");
}

rmSync(root, { recursive: true, force: true });
console.log(`outcomes selftest: ${n} checks passed`);
