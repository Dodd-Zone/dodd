// Selftest for Markdown link extraction: node packages/core-lib/src/content-links.selftest.mjs
// Same matches as the former regex on normal and random text, and linear cost on hostile text.

import { markdownTargets, relativeMarkdownTarget, rewriteMarkdownTargets } from "./content-links.mjs";

let pass = 0;
let total = 0;
function check(name, cond, detail = "") {
  total++;
  if (cond) pass++;
  console.log(`${cond ? "OK  " : "FAIL"} ${name}${detail && !cond ? `  (${String(typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 400)})` : ""}`);
}

// The pattern this module used before the scanner: the reference for what an inline link is.
const FORMER_INLINE = /(\]\()(<?)([^)\s>]+)(>?)((?:\s+"[^"]*")?\))/g;
const REFERENCE = /^(\s{0,3}\[[^\]\n]+\]:\s*)(<?)(\S+?)(>?)(?=\s|$)/gm;
const formerTargets = (text) => [...[...text.matchAll(FORMER_INLINE)].map((m) => m[3]), ...[...text.matchAll(REFERENCE)].map((m) => m[3])];
const formerRewrite = (text, rewrite) => text
  .replace(FORMER_INLINE, (all, open, lt, target, gt, close) => open + lt + rewrite(target) + gt + close)
  .replace(REFERENCE, (all, open, lt, target, gt) => open + lt + rewrite(target) + gt);
const same = (text) => {
  const a = [...markdownTargets(text)];
  const b = formerTargets(text);
  const tag = (t) => `<${t}>`;
  return JSON.stringify(a) === JSON.stringify(b) && rewriteMarkdownTargets(text, tag) === formerRewrite(text, tag);
};

// --- normal Markdown
const NORMAL = [
  "See [the plan](plan/README.md) and [other](../x/y.md#sec) or ![img](pic.png \"A title\").",
  "[a](<spaced name.md>) [b](<c.md> \"t\") [c](d.md   \"two  words\")\n[e](f.md\n\"multi\nline\")",
  "[ref]: ./target.md\n  [other]: <with space.md> \"title\"\n[x]: http://example.com/a(b)c",
  "[a](foo(1).md) [b](a>b) [c](<>) [d](<) [e]() [f](#x) [g](https://x.y/z?q=1&r=2)",
  "](](a)](b \"c\" ](d \"e)\")](<f>) trailing ](",
  "`code [a](b.md)` and [nested [x](y.md)](z.md) and [t](u.md \"v\"w)",
];
for (const [i, text] of NORMAL.entries()) check(`normal markdown #${i + 1} gives the former matches`, same(text), [[...markdownTargets(text)], formerTargets(text)]);
check("a plain link and a titled link give their targets; a space inside angle marks is no link", [...markdownTargets("[a](x.md) [b](<y z.md>) [c](w.md \"t\")")].join("|") === "x.md|w.md");
check("rewrite keeps the brackets, angle marks and title", rewriteMarkdownTargets("[a](x.md \"t\") [b](<y.md>)\n[r]: z.md", (t) => `N/${t}`) === "[a](N/x.md \"t\") [b](<N/y.md>)\n[r]: N/z.md");
check("relativeMarkdownTarget still resolves a local target", relativeMarkdownTarget("b/c.md#h", "a/x.md")?.resolved === "a/b/c.md" && relativeMarkdownTarget("https://x.y/z", "a/x.md") === undefined);

// --- random text over the characters that matter: same matches as the former pattern
let seed = 20261221;
const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
const ALPHABET = ["](", "](", "]", "(", ")", "<", ">", "\"", " ", " ", "\t", "\n", "a", "b.md", "#", " ", " ", "[x]:", "[", "x"];
let mismatch = "";
let withLinks = 0;
for (let n = 0; n < 40000 && !mismatch; n++) {
  let text = "";
  for (let k = rand() * 14 | 0; k >= 0; k--) text += ALPHABET[rand() * ALPHABET.length | 0];
  if (!same(text)) mismatch = text;
  if (formerTargets(text).length) withLinks++;
}
check("40,000 random strings give the former matches and rewrites", !mismatch, JSON.stringify(mismatch));
check("the random strings contain links to compare", withLinks > 4000, String(withLinks));

// --- hostile input: a 64 KiB string must not cost more than a moment (the former pattern took seconds)
const BIG = 64 * 1024;
const timed = (text, fn = (t) => [...markdownTargets(t)]) => {
  const t0 = process.hrtime.bigint();
  const out = fn(text);
  return { ms: Number(process.hrtime.bigint() - t0) / 1e6, out };
};
const HOSTILE = {
  "repeated link openers": "](" + "](!".repeat(BIG / 3),
  "openers then a long space run": "](".repeat(BIG / 8) + " ".repeat(BIG * 3 / 4),
  "openers then an unclosed title": "](a \"".repeat(1) + "](".repeat(BIG / 4) + "x".repeat(BIG / 2),
  "angle openers": "](<".repeat(BIG / 3),
  "titled openers without a close": "](a \"".repeat(BIG / 5),
  "a reference line with a long tail": "[a]:" + " ".repeat(BIG),
  "a long run of bracket openers": "\n[".repeat(BIG / 2),
};
for (const [name, text] of Object.entries(HOSTILE)) {
  const { ms } = timed(text);
  check(`extracting from 64 KiB of ${name} takes under 100 ms`, ms < 100, `${ms.toFixed(1)} ms`);
}
{
  const { ms } = timed(HOSTILE["repeated link openers"], (t) => rewriteMarkdownTargets(t, (x) => x));
  check("rewriting 64 KiB of repeated link openers takes under 100 ms", ms < 100, `${ms.toFixed(1)} ms`);
}
// A long target is still a link, and a valid link after hostile text is still found.
check("a valid link after hostile text is still found", [...markdownTargets(HOSTILE["repeated link openers"] + " [ok](good.md)")].includes("good.md"));
check("a 10,000-character target is still extracted", [...markdownTargets(`[a](${"p".repeat(10000)}.md)`)].length === 1);

console.log(`\n${pass}/${total} passed`);
process.exit(pass === total ? 0 : 1);
