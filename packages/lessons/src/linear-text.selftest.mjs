// Selftest for the lessons sites that read text from any writer in linear time:
// node packages/lessons/src/linear-text.selftest.mjs
// what they mask or find, and a cost that scales linearly.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { formerLessonMask, lostSecrets } from "../../core-lib/src/fixtures/former-masks.mjs";
import { BARE_ID_TEXTS, changedTexts, ID_TEXTS, shownSecrets } from "../../core-lib/src/fixtures/secret-texts.mjs";
import { scaling } from "../../core-lib/src/scaling-cost.mjs";
import { redactForCheckpoint } from "./checkpoint.mjs";
import { signature } from "./facts.mjs";
import { YAML_BLOCK_MAX, intakeProblems, parseLog, validateLog, yamlBlocks } from "./logs.mjs";
import { findSecrets, redactSecrets } from "./secrets.mjs";
import { resolveSessionHome } from "./session-home.mjs";

let pass = 0;
let total = 0;
function check(name, cond, detail = "") {
  total++;
  if (cond) pass++;
  console.log(`${cond ? "OK  " : "FAIL"} ${name}${detail && !cond ? `  (${String(typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 400)})` : ""}`);
}

// --- checkpoint email redaction
check("checkpoint: an address is masked, an allowed one and the words around them stay", redactForCheckpoint(`mail  a${"@"}b.dev  or  x@example.com  now`) === "mail  [redacted:email]  or  x@example.com  now");
check("checkpoint: an allowed name counts only as the whole domain, in any case", redactForCheckpoint(`x${"@"}example.com.b.dev x${"@"}b.example.com`) === "[redacted:email] [redacted:email]" && ["example.org", "example.net", "Example.COM", "users.noreply.github.com", "anthropic.com"].every((d) => redactForCheckpoint(`x${"@"}${d}`) === `x${"@"}${d}`));
check("checkpoint: no text is an empty text", redactForCheckpoint(null) === "" && redactForCheckpoint(undefined) === "");
check("checkpoint: the ids of commits and threads stay", ID_TEXTS.every((t) => redactForCheckpoint(t) === t), ID_TEXTS.map(redactForCheckpoint).join(" | "));
check("checkpoint: a long id that nothing names is masked", BARE_ID_TEXTS.every((t) => redactForCheckpoint(t).includes("[redacted")), BARE_ID_TEXTS.map(redactForCheckpoint).join(" | "));
check("redactSecrets: hides these ids, as a page does", ID_TEXTS.every((t) => redactSecrets(t).includes("[redacted")), ID_TEXTS.map((t) => redactSecrets(t)).join(" | "));

for (const [name, hostile] of [["a long run of address characters", (n) => "a".repeat(n)], ["an at sign and a long run of dashes", (n) => `a@${"-".repeat(n)}`]]) {
  const a = scaling(redactForCheckpoint, hostile, 1 << 12);
  check(`checkpoint: ${name} scales linearly (${a.text})`, a.linear);
}

// --- the shared examples of secrets and of ordinary texts, through the functions that mask session text
for (const [name, mask] of [["redactSecrets", redactSecrets], ["redactForCheckpoint", redactForCheckpoint], ["an error signature", signature]]) {
  const shown = shownSecrets(mask);
  check(`${name}: no value stays in any of the shared spellings`, shown.length === 0, shown);
}
{
  const { checked, lost } = lostSecrets(formerLessonMask, redactSecrets, 2);
  check(`redactSecrets: hides what it hid before (${checked} texts)`, checked > 20_000 && !lost.length, [lost.length, ...lost.slice(0, 5)]);
}
check("redactSecrets: ordinary texts stay as they are", changedTexts(redactSecrets).length === 0, changedTexts(redactSecrets));

// --- token shapes, through the functions that read session text
for (const [name, fn] of [["findSecrets", findSecrets], ["redactSecrets", redactSecrets], ["redactForCheckpoint", redactForCheckpoint]]) {
  const r = scaling(fn, (n) => "eyJ-".repeat(n / 4), 1 << 12);
  check(`${name}: a long run of token characters scales linearly (${r.text})`, r.linear);
}

// --- YAML blocks of a session log
check("session log: the YAML blocks are found in both spellings and line endings, an open one is not", JSON.stringify(yamlBlocks("```yaml\na: 1\n```\ntext\n```yml title\r\nb: [x]\r\nc: 2\r\n```\n```js\nx\n```\n```yaml\nopen")) === JSON.stringify(["a: 1", "b: [x]\r\nc: 2"]));
check("session log: a closing fence opens no block, and a fence right after the opening one closes none", JSON.stringify([yamlBlocks("```yaml\na\n```yaml\nb\n```"), yamlBlocks("```yaml\n```\n")]) === JSON.stringify([["a"], []]));
check("session log: a block can open right after a closing fence, not inside one, and not without a line end", JSON.stringify(["```yaml\na\n``````yaml\nb\n```", "```yaml\na\n`````yaml\nb\n```", "x\n```yaml"].map(yamlBlocks)) === JSON.stringify([["a", "b"], ["a"], []]));
const LOG_SHAPES = [(n) => " ```yaml\n".repeat(n / 8), (n) => "```yaml".repeat(n / 8), (n) => "```yaml\na\n```\n".repeat(n / 16)];
for (const [i, hostile] of LOG_SHAPES.entries()) {
  const a = scaling(yamlBlocks, hostile, 1 << 12);
  check(`session log: text shape ${i + 1}: cost scales linearly (${a.text})`, a.linear);
}
{
  const block = (yaml) => `\n\`\`\`yaml\n${yaml}\n\`\`\`\n`;
  const signals = "friction-signals:\n  - type: retry\n    what: w";
  const sized = (size) => `note: ${"x".repeat(size - "note: ".length)}`;
  const head = "---\nschema: 3\ntype: session\ndate: 2026-12-22\nsession_id: s\n---\n";
  const at = parseLog(head + block(sized(YAML_BLOCK_MAX)) + block(signals));
  check("session log: a block at the size limit is parsed", at.errors.length === 0 && at.data.note.length === YAML_BLOCK_MAX - "note: ".length && at.blocks === 2, JSON.stringify(at.errors));
  const over = parseLog(head + block(sized(YAML_BLOCK_MAX + 1)) + block(signals));
  check("session log: a longer block is reported as skipped, and the other blocks still count", over.blocks === 2 && over.data.note === undefined && over.data["friction-signals"].length === 1 && over.errors.length === 1 && /^YAML block 1 is \d+ characters and was skipped; the limit is \d+$/.test(over.errors[0]), JSON.stringify(over.errors));
  check("session log: the skipped block shows in the log's check and in the intake's report", validateLog(over).errors.some((e) => e.includes("was skipped")) && intakeProblems(over, "lesson").some((e) => e.includes("was skipped")) && intakeProblems(over, "proposal").some((e) => e.includes("was skipped")));
}

// --- session home: a task lists the session in frontmatter, with or without a trailing comment
const ws = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), "dodd-linear-text-"));
try {
  const content = path.join(ws, "content");
  fs.mkdirSync(path.join(content, "tasks"), { recursive: true });
  fs.mkdirSync(path.join(content, "missions", "2026-12-01-alpha", "sessions"), { recursive: true });
  fs.writeFileSync(path.join(content, "missions", "2026-12-01-alpha", "README.md"), "---\ntitle: Alpha\nstatus: active\n---\n");
  const sid = "11112222-3333-4444-5555-666677778888";
  const task = (sessions) => `---\nid: T-0001\ntitle: One\nlinks: [alpha]\nsessions: ${sessions}\n---\n`;
  for (const [label, sessions] of [["plain", `[${sid}]`], ["with a comment", `[${sid}]   # who ran it`], ["with a tab and a comment", `[${sid}] \t# x`], ["a block value", `\n  - ${sid}`]]) {
    fs.writeFileSync(path.join(content, "tasks", "T-0001-one.md"), task(sessions));
    const home = resolveSessionHome(ws, { sessionId: sid });
    check(`session home: a task listing the session ${label} gives its home`, home.home === "missions/2026-12-01-alpha", JSON.stringify(home));
  }
} finally {
  fs.rmSync(ws, { recursive: true, force: true });
}

console.log(`\n${pass}/${total} passed`);
process.exit(pass === total ? 0 : 1);
