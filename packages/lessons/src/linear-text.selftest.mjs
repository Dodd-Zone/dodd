// Selftest for the lessons sites that read text from any writer with linear-time handling:
// node packages/lessons/src/linear-text.selftest.mjs
// Same results as the former patterns on random text, and a cost that scales linearly.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { scaling } from "../../core-lib/src/scaling-cost.mjs";
import { redactForCheckpoint } from "./checkpoint.mjs";
import { findSecrets, redactSecrets } from "./secrets.mjs";
import { resolveSessionHome } from "./session-home.mjs";

let pass = 0;
let total = 0;
function check(name, cond, detail = "") {
  total++;
  if (cond) pass++;
  console.log(`${cond ? "OK  " : "FAIL"} ${name}${detail && !cond ? `  (${String(typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 400)})` : ""}`);
}

let seed = 20261222;
const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
const randomText = (alphabet, maxLen) => {
  let s = "";
  for (let k = (rand() * maxLen) | 0; k >= 0; k--) s += alphabet[(rand() * alphabet.length) | 0];
  return s;
};

// --- checkpoint email redaction
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const formerRedact = (text) => redactSecrets(String(text ?? "")).replace(EMAIL_RE, (m) => (/@(example\.(com|org|net)|users\.noreply\.github\.com|anthropic\.com)$/i.test(m) ? m : "[redacted:email]"));
const ALPHABET = ["a", "b", "A", "Z", ".", "-", "@", " ", "\n", "example.com", "x", "y.io", "Y.IO", "example.org", "users.noreply.github.com", "anthropic.com", "z.dev"];
let bad = "";
for (let n = 0; n < 20000 && !bad; n++) {
  const text = randomText(ALPHABET, 14);
  if (redactForCheckpoint(text) !== formerRedact(text)) bad = text;
}
check("checkpoint: 20,000 random strings are redacted as before", !bad, JSON.stringify(bad));
check("checkpoint: an address is masked, an allowed one and the words around them stay", redactForCheckpoint(`mail  a${"@"}b.dev  or  x@example.com  now`) === "mail  [redacted:email]  or  x@example.com  now");

for (const [name, hostile] of [["a long run of address characters", (n) => "a".repeat(n)], ["an at sign and a long run of dashes", (n) => `a@${"-".repeat(n)}`]]) {
  const a = scaling(redactForCheckpoint, hostile, 1 << 12);
  check(`checkpoint: ${name} scales linearly (${a.text})`, a.linear);
  const b = scaling(formerRedact, hostile, 1 << 10, 9);
  check(`checkpoint: the same check fails on the former code (${b.text})`, !b.linear);
}

// --- token shapes, through the functions that read session text
for (const [name, fn] of [["findSecrets", findSecrets], ["redactSecrets", redactSecrets], ["redactForCheckpoint", redactForCheckpoint]]) {
  const r = scaling(fn, (n) => "eyJ-".repeat(n / 4), 1 << 12);
  check(`${name}: a long run of token characters scales linearly (${r.text})`, r.linear);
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
