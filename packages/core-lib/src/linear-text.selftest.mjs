// Selftest for the linear text helpers: node packages/core-lib/src/linear-text.selftest.mjs
// Each helper stands in for a former regex at the sites named below. It must give the same result
// on random and edge text, keep words apart, and cost time linear in the text. The cost check
// (scaling-cost.mjs) compares two sizes by ratio; the same check run on a steep reader, the former
// pattern or one written for it, must fail, which shows it can tell the two apart.

import {
  instanceValue, lineValueAfterKey, newlineTerminatedLines, onOneLine, replaceEmails, stripTrailingComment,
} from "./linear-text.mjs";
import { patchFrontmatter } from "./frontmatter.mjs";
import { parseSimpleYaml, quoteFlowKeys } from "./models.mjs";
import { shortText } from "./outcomes.mjs";
import { isRolloutPath } from "./quotas.mjs";
import { scaling } from "./scaling-cost.mjs";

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

// --- the former pattern at each site, and the helper that replaces it. For the instance block it
// has `[ \t].*` where it had `[ \t]+.*`: both take the same lines, but the former one could split the
// blanks of each line in many ways. That makes it cheap, so the cost check of these sites (`steep`)
// uses a steep reader written for it.
const CONFIG = ["instance:\n", "instance:", "\ninstance:\n", "  name: ab\n", "\tname:\n", "  name: 'x.y'\n", "  staging: true\n", "  staging:", "  staging: trueish\n", " staging: false\n",
  "  kind: work\n", "  # name: no\n", "name: top\n", " ", "\t", "\n", "\n", "\r", "\u2028", "true", "name:", "\"", "a-b", "\f"];
const configLines = (n) => `instance:\n${"   kind: work\n".repeat(n)}`;
/** A steep reader of the block: at each line it reads the block again from its start. */
const rereading = (read) => (text) => {
  let found;
  for (let end = text.indexOf("\n"); end !== -1 && found === undefined; end = text.indexOf("\n", end + 1)) found = read(text.slice(0, end + 1));
  return found;
};
const STAGING = /^instance:\s*\n(?:[ \t].*\n)*?[ \t]+staging:\s*(true)\b/m;
const NAME = /^instance:\s*\n(?:[ \t].*\n)*?[ \t]+name:\s*([\w-]+)/m;
const NAME_ON_LINE = /^instance:[ \t]*\r?\n(?:[ \t].*\r?\n)*?[ \t]+name:[ \t]*["']?([\w.-]+)/m;
const BREAKS = ["\n", "\r", " ", " "];
const SITES = [
  { site: "task body trim (mcp server, decisions)", former: (s) => s.replace(/\s+$/, ""), now: (s) => s.trimEnd(), alphabet: ["a", " ", "\t", "\n", "\r", " ", "﻿", " ", "　", "b"],
    hostile: (n) => `a${" ".repeat(n)}b` },
  { site: "frontmatter lines (patchFrontmatter)", former: (s) => s.match(/[^\n]*\n/g) ?? [], now: newlineTerminatedLines, alphabet: ["a", "b", "\n", "\r", " ", ":"], hostile: (n) => "x".repeat(n) },
  { site: "comment after a blank (session home lists)", former: (s) => s.replace(/\s+#.*$/, ""), now: stripTrailingComment, alphabet: ["a", " ", "\t", "#", "\n", "\r", " ", " ", "b"],
    hostile: (n) => `a${" ".repeat(n)}b` },
  { site: "email redaction (outcomes, checkpoint)", former: (s) => s.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, (m) => `<${m}>`), now: (s) => replaceEmails(s, (m) => `<${m}>`),
    alphabet: ["a", "b", "A", "Z", "1", ".", "-", "_", "%", "+", "@", "@", "c", "o", "m", " ", "\n", "é", "b.co", "y.org", "B.CO", "y.Org"], hostile: (n) => "a".repeat(n) },
  { site: "email redaction, domain side", former: (s) => s.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, (m) => `<${m}>`), now: (s) => replaceEmails(s, (m) => `<${m}>`),
    alphabet: ["a", "A", "@", ".", "-", "b", "Z", "co", "CO", "b.c", "x.io", "X.IO"], hostile: (n) => `a@${"-".repeat(n)}` },
  { site: "mission title (brief)", former: (s) => s.match(/^title:\s*["']?(.+?)["']?\s*$/m)?.[1], now: (s) => lineValueAfterKey(s, "title", true),
    alphabet: ["title:", "title:", "gitdir:", " ", "\t", ...BREAKS, "\"", "'", "a", "b", "#", " ", "x", " "], hostile: (n) => `title: a${" ".repeat(n)}x` },
  { site: "worktree gitdir line (project context)", former: (s) => /^gitdir:\s*(.+?)\s*$/m.exec(s)?.[1], now: (s) => lineValueAfterKey(s, "gitdir"),
    alphabet: ["gitdir:", "gitdir:", "title:", " ", "\t", ...BREAKS, "\"", "a", "b", " ", "x", " "], hostile: (n) => `gitdir: a${" ".repeat(n)}x` },
  { site: "flow mapping keys (models)", former: (s) => s.replace(/(['"])?([a-zA-Z0-9_-]+)\1\s*:/g, '"$2":'), now: quoteFlowKeys,
    alphabet: ["a", "b", "-", "_", "1", '"', "'", ":", " ", "\n", "{", "}", ",", "[", "]"], hostile: (n) => "a".repeat(n) },
  { site: "refused command in Codex's error text (claude-runner)", former: (s) => /exec_command failed:.*Rejected\(/.test(s) || undefined, now: (s) => onOneLine(s, "exec_command failed:", "Rejected(") || undefined,
    alphabet: ["exec_command failed:", "exec_command failed", "exec_command", "Rejected(", "Rejected", "(", ":", " ", "\n", "\r", "\u2028", "x"], hostile: (n) => "exec_command failed:".repeat(n / 16) },
  { site: "Codex rollout path (quotas)", former: (s) => /rollout-.*\.jsonl$/.test(s) || undefined, now: (s) => isRolloutPath(s) || undefined,
    alphabet: ["rollout-", "rollout-", "rollout", ".jsonl", ".jsonl", ".json", "l", "/", "\\", "a", "\n", "\r", "\u2029"], hostile: (n) => "rollout-".repeat(n / 8) },
  { site: "staging mark (staging.mjs)", former: (s) => STAGING.exec(s)?.[1], now: (s) => instanceValue(s, "staging", /(true)\b/, { acrossLines: true }),
    alphabet: CONFIG, hostile: configLines, steep: true },
  { site: "instance name (upgrade.mjs)", former: (s) => NAME.exec(s)?.[1], now: (s) => instanceValue(s, "name", /([\w-]+)/, { acrossLines: true }),
    alphabet: CONFIG, hostile: configLines, steep: true },
  { site: "instance name (lessons hook)", former: (s) => NAME_ON_LINE.exec(s)?.[1], now: (s) => instanceValue(s, "name", /["']?([\w.-]+)/),
    alphabet: CONFIG, hostile: configLines, steep: true },
];

for (const { site, former, now, alphabet, hostile } of SITES) {
  const long = hostile(2000);
  let bad = "";
  let hits = 0;
  for (let n = 0; n < 60000 && !bad; n++) {
    const text = alphabet === CONFIG ? randomText(alphabet, 16).replace(/\r+\n/g, "\n") : randomText(alphabet, 16);
    const a = now(text);
    const b = former(text);
    if (JSON.stringify(a) !== JSON.stringify(b)) bad = JSON.stringify([text, a, b]);
    if (b !== undefined && JSON.stringify(b) !== JSON.stringify(text) && JSON.stringify(b) !== "[]") hits++;
    if (alphabet === CONFIG && now(text.replaceAll("\n", "\r\n")) !== b) bad ||= JSON.stringify(["with Windows line endings", text, b]);
  }
  check(`${site}: 60,000 random strings give the former result`, !bad, bad);
  check(`${site}: the random strings exercise a change or a match`, hits > 500, String(hits));
  check(`${site}: the result on long hostile text is the former result`, JSON.stringify(now(long)) === JSON.stringify(former(long)));
}

// --- cost: the ratio between two sizes, for the helper and (which must fail) a steep reader
for (const { site, former, now, hostile, steep } of SITES) {
  const a = scaling(now, hostile, steep ? 1 << 8 : 1 << 12);
  check(`${site}: cost scales linearly (${a.text})`, a.linear);
  const b = steep ? scaling(rereading(former), hostile, 1 << 6, 3) : scaling(former, hostile, 1 << 10, 9);
  check(`${site}: the same check fails on ${steep ? "a reader that starts again at each line" : "the former pattern"} (${b.text})`, !b.linear);
}

// --- the instance block: what ends a line of it, any place in the block, any line endings
for (const [name, end] of [["a lone carriage return", "\r"], ["U+2028", "\u2028"], ["U+2029", "\u2029"]]) {
  const texts = [`instance:\n  a${end}b\n  name: x\n`, `instance:\n ${end}  name: x\n`, `instance:\n  a${end}`, `instance:\n  a${end}\r\n  name: x\n`];
  check(`the instance block ends at a line with ${name} in it, as the former pattern read it`, texts.every((s) => instanceValue(s, "name", /["']?([\w.-]+)/) === undefined && NAME_ON_LINE.exec(s) === null));
}
check("the instance block ends with a line that has no line break", instanceValue("instance:\n  a", "name", /(\w+)/) === undefined && instanceValue("instance:\n  a\n  name: x", "name", /(\w+)/) === "x");
for (const [endings, eol] of [["LF", "\n"], ["CRLF", "\r\n"]]) {
  const others = ["  kind: work", "  # a note", "  port: 1"];
  const config = (...lines) => ["# mine", "instance:", ...lines, "jobs:", "  name: a-job", ""].join(eol);
  for (const [place, at] of [["first", 0], ["in the middle", 1], ["last", 3]]) {
    const read = (line, ...args) => instanceValue(config(...others.toSpliced(at, 0, line)), ...args);
    check(`the instance block with ${endings} endings, key ${place}: the name and the staging mark are found`,
      read("  name: home-pc", "name", /([\w-]+)/, { acrossLines: true }) === "home-pc" && read("  name: 'home.pc'", "name", /["']?([\w.-]+)/) === "home.pc" && read("  staging: true", "staging", /(true)\b/, { acrossLines: true }) === "true");
  }
  check(`the instance block with ${endings} endings, key missing: nothing is found, not even the same key in another block`,
    instanceValue(config(...others), "name", /([\w-]+)/, { acrossLines: true }) === undefined && instanceValue(config(...others), "name", /["']?([\w.-]+)/) === undefined && instanceValue(`jobs:${eol}  name: x${eol}`, "name", /(\w+)/) === undefined);
}

// --- words are never joined: only the end of a text and the comment are cut
check("trailing trims keep blanks between words", "a  b \t".trimEnd() === "a  b" && stripTrailingComment("a  b   # c") === "a  b" && stripTrailingComment("a \t b") === "a \t b");
check("a title keeps its inner blanks and loses its quotes and outer blanks", lineValueAfterKey("title:   \"two   words\"  \n", "title", true) === "two   words");
check("an address is replaced alone", replaceEmails(`mail  a.b${"@"}c.org  and\tx${"@"}y.io.`, () => "[e]") === "mail  [e]  and\t[e].");

for (const [part, address] of [["local part", ["JO.Doe", "example.org"]], ["domain", ["jo.doe", "EXAMPLE.Host.org"]], ["top-level part", ["jo.doe", "example.ORG"]]]) {
  check(`uppercase letters in the ${part} of an address are masked with it`, replaceEmails(`mail ${address.join("@")} now`, () => "[e]") === "mail [e] now", replaceEmails(`mail ${address.join("@")} now`, () => "[e]"));
}

// --- the sites themselves, through the real functions
check("patchFrontmatter still edits a key and leaves the rest alone", patchFrontmatter("---\ntitle: One\nstatus: draft\ntags:\n  - a\n---\nbody\n", { status: "done" }) === "---\ntitle: One\nstatus: done\ntags:\n  - a\n---\nbody\n");
const lists = [["a: [x/y, 'b c', \"d\", 3]\nz: 1", { a: ["x/y", "b c", "d", 3], z: 1 }], ["a: [\n  x,\n  y, # why\n]\nz: 1", { a: ["x", "y"], z: 1 }], ["a:\n- x\n- y\nz: 1", { a: ["x", "y"], z: 1 }], ["a:\n  b:\n  - x\n  c: 2\nz: 1", { a: { b: ["x"], c: 2 }, z: 1 }], ["a: []\nz: 1", { a: [], z: 1 }], ["a: [x\nz: 1", { a: "[x", z: 1 }], ["a: [x, [y]]\nz: 1", { a: "[x, [y]]", z: 1 }], ["a:\nz: 1", { a: {}, z: 1 }],
  ["\ufeffa:\n- x\nz: 1", { a: ["x"], z: 1 }], ["a: [Al's/x, Bo's/y]\nz: 1", { a: ["Al's/x", "Bo's/y"], z: 1 }], ["t: |\n  range: [0, 1)\na:\n  - x\nu: |\n  rest: (0, 1]\nz: 1", { t: "|", range: "[0, 1)", a: ["x"], u: "|", rest: "(0, 1]", z: 1 }]];
check("parseSimpleYaml reads a list in brackets, over several lines, and right under its key", lists.every(([text, want]) => JSON.stringify(parseSimpleYaml(text)) === JSON.stringify(want)), lists.map(([text]) => JSON.stringify(parseSimpleYaml(text))).join(" "));
check("parseSimpleYaml reads a flow mapping with bare and quoted keys", JSON.stringify(parseSimpleYaml("k: { a: 1, 'b-c': 2, \"d\": 3 }\n")) === '{"k":{"a":1,"b-c":2,"d":3}}', JSON.stringify(parseSimpleYaml("k: { a: 1, 'b-c': 2, \"d\": 3 }\n")));
check("shortText masks an address and keeps the words around it", shortText(`write  to  jo.doe${"@"}example.org   please`, 100) === "write to [redacted:email] please");

console.log(`\n${pass}/${total} passed`);
process.exit(pass === total ? 0 : 1);
