// Selftest for the linear text helpers: node packages/core-lib/src/linear-text.selftest.mjs
// Each helper stands in for a former regex at the sites named below. It must give the same result
// on random and edge text, keep words apart, and cost time linear in the text. A cost check is a
// scaling ratio (best of three runs at two sizes), so a busy machine cannot fail it; the same check
// run on the former pattern must fail, which shows it can tell the two apart.

import {
  lineValueAfterKey, newlineTerminatedLines, replaceEmails, stripTrailingComment, trimSlashes, trimTrailingSeparators, trimTrailingSlashes,
} from "./linear-text.mjs";
import { patchFrontmatter } from "./frontmatter.mjs";
import { parseSimpleYaml, quoteFlowKeys } from "./models.mjs";
import { shortText } from "./outcomes.mjs";

let pass = 0;
let total = 0;
function check(name, cond, detail = "") {
  total++;
  if (cond) pass++;
  console.log(`${cond ? "OK  " : "FAIL"} ${name}${detail && !cond ? `  (${String(typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 400)})` : ""}`);
}

let seed = 20261222;
const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
function randomText(alphabet, maxLen) {
  let s = "";
  for (let k = (rand() * maxLen) | 0; k >= 0; k--) s += alphabet[(rand() * alphabet.length) | 0];
  return s;
}

// --- the former pattern at each site, and the helper that replaces it
const BREAKS = ["\n", "\r", " ", " "];
const SITES = [
  { site: "task body trim (mcp server, decisions)", former: (s) => s.replace(/\s+$/, ""), now: (s) => s.trimEnd(), alphabet: ["a", " ", "\t", "\n", "\r", " ", "﻿", " ", "　", "b"],
    hostile: (n) => `a${" ".repeat(n)}b` },
  { site: "trailing slashes (path trims)", former: (s) => s.replace(/\/+$/, ""), now: trimTrailingSlashes, alphabet: ["/", "/", "a", "\\", " "], hostile: (n) => `${"/".repeat(n)}a` },
  { site: "slashes at both ends (content-index link)", former: (s) => s.replace(/^\/+|\/+$/g, ""), now: trimSlashes, alphabet: ["/", "/", "a", "\\", " "], hostile: (n) => `a${"/".repeat(n)}a` },
  { site: "trailing separators (conversion preview)", former: (s) => s.replace(/[\\/]+$/, ""), now: trimTrailingSeparators, alphabet: ["/", "\\", "a", " "], hostile: (n) => `${"\\/".repeat(n / 2)}a` },
  { site: "frontmatter lines (patchFrontmatter)", former: (s) => s.match(/[^\n]*\n/g) ?? [], now: newlineTerminatedLines, alphabet: ["a", "b", "\n", "\r", " ", ":"], hostile: (n) => "x".repeat(n) },
  { site: "comment after a blank (session home lists)", former: (s) => s.replace(/\s+#.*$/, ""), now: stripTrailingComment, alphabet: ["a", " ", "\t", "#", "\n", "\r", " ", " ", "b"],
    hostile: (n) => `a${" ".repeat(n)}b` },
  { site: "email redaction (outcomes, checkpoint)", former: (s) => s.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, (m) => `<${m}>`), now: (s) => replaceEmails(s, (m) => `<${m}>`),
    alphabet: ["a", "b", "1", ".", "-", "_", "%", "+", "@", "@", "c", "o", "m", " ", "\n", "é", "b.co", "y.org"], hostile: (n) => "a".repeat(n) },
  { site: "email redaction, domain side", former: (s) => s.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, (m) => `<${m}>`), now: (s) => replaceEmails(s, (m) => `<${m}>`),
    alphabet: ["a", "@", ".", "-", "b", "co", "b.c", "x.io"], hostile: (n) => `a@${"-".repeat(n)}` },
  { site: "mission title (brief)", former: (s) => s.match(/^title:\s*["']?(.+?)["']?\s*$/m)?.[1], now: (s) => lineValueAfterKey(s, "title", true),
    alphabet: ["title:", "title:", "gitdir:", " ", "\t", ...BREAKS, "\"", "'", "a", "b", "#", " ", "x", " "], hostile: (n) => `title: a${" ".repeat(n)}x` },
  { site: "worktree gitdir line (project context)", former: (s) => /^gitdir:\s*(.+?)\s*$/m.exec(s)?.[1], now: (s) => lineValueAfterKey(s, "gitdir"),
    alphabet: ["gitdir:", "gitdir:", "title:", " ", "\t", ...BREAKS, "\"", "a", "b", " ", "x", " "], hostile: (n) => `gitdir: a${" ".repeat(n)}x` },
  { site: "flow mapping keys (models)", former: (s) => s.replace(/(['"])?([a-zA-Z0-9_-]+)\1\s*:/g, '"$2":'), now: quoteFlowKeys,
    alphabet: ["a", "b", "-", "_", "1", '"', "'", ":", " ", "\n", "{", "}", ",", "[", "]"], hostile: (n) => "a".repeat(n) },
];

for (const { site, former, now, alphabet, hostile } of SITES) {
  let bad = "";
  let hits = 0;
  for (let n = 0; n < 60000 && !bad; n++) {
    const text = randomText(alphabet, 16);
    const a = now(text);
    const b = former(text);
    if (JSON.stringify(a) !== JSON.stringify(b)) bad = JSON.stringify([text, a, b]);
    if (b !== undefined && JSON.stringify(b) !== JSON.stringify(text) && JSON.stringify(b) !== "[]") hits++;
  }
  check(`${site}: 60,000 random strings give the former result`, !bad, bad);
  check(`${site}: the random strings exercise a change or a match`, hits > 500, String(hits));
  const big = hostile(1 << 16);
  check(`${site}: the result on large hostile text is the former result`, JSON.stringify(now(hostile(2000))) === JSON.stringify(former(hostile(2000))) && now(big) !== undefined);
}

// --- cost: a scaling ratio, best of three at each size
const best = (fn, text) => {
  let ms = Infinity;
  for (let i = 0; i < 3; i++) {
    const t0 = process.hrtime.bigint();
    fn(text);
    ms = Math.min(ms, Number(process.hrtime.bigint() - t0) / 1e6);
  }
  return ms;
};
/** True when the cost grows about linearly: a fourfold text costs under 8 times as much (linear is 4, quadratic 16), or finishes within 40 ms. */
function scalesLinearly(fn, hostile, small, large) {
  const t1 = best(fn, hostile(small));
  const t2 = best(fn, hostile(large));
  return { ok: t2 < 40 || t2 / Math.max(t1, 0.05) < 8, t1, t2 };
}
for (const { site, former, now, hostile } of SITES) {
  const a = scalesLinearly(now, hostile, 1 << 16, 1 << 18);
  check(`${site}: cost scales linearly (${a.t1.toFixed(1)} ms, ${a.t2.toFixed(1)} ms for four times the text)`, a.ok);
  const b = scalesLinearly(former, hostile, 1 << 12, 1 << 14);
  check(`${site}: the same check fails on the former pattern (${b.t1.toFixed(1)} ms, ${b.t2.toFixed(1)} ms)`, !b.ok);
}

// --- words are never joined: only the end of a text and the comment are cut
check("trailing trims keep blanks between words", "a  b \t".trimEnd() === "a  b" && stripTrailingComment("a  b   # c") === "a  b" && stripTrailingComment("a \t b") === "a \t b");
check("a title keeps its inner blanks and loses its quotes and outer blanks", lineValueAfterKey("title:   \"two   words\"  \n", "title", true) === "two   words");
check("an address is replaced alone", replaceEmails(`mail  a.b${"@"}c.org  and\tx${"@"}y.io.`, () => "[e]") === "mail  [e]  and\t[e].");

// --- the sites themselves, through the real functions
check("patchFrontmatter still edits a key and leaves the rest alone", patchFrontmatter("---\ntitle: One\nstatus: draft\ntags:\n  - a\n---\nbody\n", { status: "done" }) === "---\ntitle: One\nstatus: done\ntags:\n  - a\n---\nbody\n");
check("parseSimpleYaml reads a flow mapping with bare and quoted keys", JSON.stringify(parseSimpleYaml("k: { a: 1, 'b-c': 2, \"d\": 3 }\n")) === '{"k":{"a":1,"b-c":2,"d":3}}', JSON.stringify(parseSimpleYaml("k: { a: 1, 'b-c': 2, \"d\": 3 }\n")));
check("shortText masks an address and keeps the words around it", shortText(`write  to  jo.doe${"@"}example.org   please`, 100) === "write to [redacted:email] please");

console.log(`\n${pass}/${total} passed`);
process.exit(pass === total ? 0 : 1);
