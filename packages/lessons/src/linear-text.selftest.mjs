// Selftest for the lessons sites that read text from any writer with linear-time handling:
// node packages/lessons/src/linear-text.selftest.mjs
// Same results as the former patterns on random text, and a cost that scales linearly.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { redactForCheckpoint } from "./checkpoint.mjs";
import { redactSecrets } from "./secrets.mjs";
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
const ALPHABET = ["a", "b", ".", "-", "@", " ", "\n", "example.com", "x", "y.io", "example.org", "users.noreply.github.com", "anthropic.com", "z.dev"];
let bad = "";
for (let n = 0; n < 20000 && !bad; n++) {
  const text = randomText(ALPHABET, 14);
  if (redactForCheckpoint(text) !== formerRedact(text)) bad = text;
}
check("checkpoint: 20,000 random strings are redacted as before", !bad, JSON.stringify(bad));
check("checkpoint: an address is masked, an allowed one and the words around them stay", redactForCheckpoint(`mail  a${"@"}b.dev  or  x@example.com  now`) === "mail  [redacted:email]  or  x@example.com  now");

const best = (fn, text) => {
  let ms = Infinity;
  for (let i = 0; i < 3; i++) {
    const t0 = process.hrtime.bigint();
    fn(text);
    ms = Math.min(ms, Number(process.hrtime.bigint() - t0) / 1e6);
  }
  return ms;
};
// Linear cost grows about fourfold for a fourfold text (quadratic: sixteenfold); a run under 40 ms passes.
const linear = (fn, hostile, small, large) => {
  const t1 = best(fn, hostile(small));
  const t2 = best(fn, hostile(large));
  return { ok: t2 < 40 || t2 / Math.max(t1, 0.05) < 8, t1, t2 };
};
for (const [name, hostile] of [["a long run of address characters", (n) => "a".repeat(n)], ["an at sign and a long run of dashes", (n) => `a@${"-".repeat(n)}`]]) {
  const a = linear(redactForCheckpoint, hostile, 1 << 16, 1 << 18);
  check(`checkpoint: ${name} scales linearly (${a.t1.toFixed(1)} ms, ${a.t2.toFixed(1)} ms)`, a.ok);
  const b = linear(formerRedact, hostile, 1 << 12, 1 << 14);
  check(`checkpoint: the same check fails on the former code (${b.t1.toFixed(1)} ms, ${b.t2.toFixed(1)} ms)`, !b.ok);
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
  const hostile = (n) => task(`[${sid}]${" ".repeat(n)}x`);
  const t = (n) => { fs.writeFileSync(path.join(content, "tasks", "T-0001-one.md"), hostile(n)); return best(() => resolveSessionHome(ws, { sessionId: sid }), null); };
  const t1 = t(3000);
  const t2 = t(5900);
  check(`session home: a long blank run in a task's frontmatter costs no more than the file's bounded head (${t1.toFixed(1)} ms, ${t2.toFixed(1)} ms)`, t2 < 40 || t2 / Math.max(t1, 0.05) < 8);
} finally {
  fs.rmSync(ws, { recursive: true, force: true });
}

console.log(`\n${pass}/${total} passed`);
process.exit(pass === total ? 0 : 1);
