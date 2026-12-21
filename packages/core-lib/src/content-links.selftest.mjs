// Selftest for Markdown link extraction: node packages/core-lib/src/content-links.selftest.mjs
// Same matches as the former regexes on normal and random text, and linear cost on hostile text.

import { markdownTargets, relativeMarkdownTarget, rewriteMarkdownTargets, wikiLinkTargets } from "./content-links.mjs";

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

// --- wiki links: the same matches as the former pattern
const FORMER_WIKI = /\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g;
const formerWiki = (text) => [...text.matchAll(FORMER_WIKI)].map((m) => m[1]);
const sameWiki = (text) => JSON.stringify([...wikiLinkTargets(text)]) === JSON.stringify(formerWiki(text));
const WIKI_NORMAL = [
  "See [[plan]] and [[other note|a label]] and [[page#heading]] and [[a#b|c]].",
  "[[a]] [[b]]\n[[c|d\ne]] [[ spaced name ]] [[x|y#z]] [[|none]] [[#none]] [[]] [[a]",
  "[[[nested]]] [[a[[b]] [[a|b[[c]] ]] [[ [[x]]",
  "[[a|label with ] inside]] [[b|c]]]] [[d#e]f]]",
];
for (const [i, text] of WIKI_NORMAL.entries()) check(`wiki links in normal text #${i + 1} give the former matches`, sameWiki(text), [[...wikiLinkTargets(text)], formerWiki(text)]);
{
  const WIKI_ALPHABET = ["[[", "[[", "[", "]", "]]", "|", "#", "a", "b c", "\n", " ", "x|y", "#h"];
  let wikiMismatch = "";
  let wikiWithLinks = 0;
  for (let n = 0; n < 40000 && !wikiMismatch; n++) {
    let text = "";
    for (let k = rand() * 14 | 0; k >= 0; k--) text += WIKI_ALPHABET[rand() * WIKI_ALPHABET.length | 0];
    if (!sameWiki(text)) wikiMismatch = text;
    if (formerWiki(text).length) wikiWithLinks++;
  }
  check("40,000 random strings give the former wiki matches", !wikiMismatch, JSON.stringify(wikiMismatch));
  check("the random wiki strings contain links to compare", wikiWithLinks > 4000, String(wikiWithLinks));
  // Structured: every opener, target, label and closer shape, in every pair.
  const OPEN = ["[[", "[[[", "[", ""];
  const TARGET = ["a", "a b", "a[b", "", "a\nb"];
  const LABEL = ["", "|l", "#h", "|l]x", "#h|l", "|l[[m"];
  const CLOSE = ["]]", "]", "]]]", "] ]", ""];
  let structured = "";
  for (const o of OPEN) for (const t of TARGET) for (const l of LABEL) for (const c of CLOSE) {
    const one = o + t + l + c;
    for (const text of [one, one + one, one + "x" + one]) if (!sameWiki(text)) structured = text;
  }
  check("every structured opener, target, label and closer shape gives the former wiki matches", !structured, JSON.stringify(structured));
}

// --- hostile input. A check stays steady under load: the first run under the limit passes; a run
// over four times the limit is a real slowdown and fails at once; one in between is tried again.
const BIG = 128 * 1024;
const LIMIT_MS = 500;
function steady(fn) {
  let ms = 0;
  for (let attempt = 0; attempt < 3; attempt++) {
    const t0 = process.hrtime.bigint();
    fn();
    ms = Number(process.hrtime.bigint() - t0) / 1e6;
    if (ms < LIMIT_MS) return { ok: true, ms };
    if (ms > 4 * LIMIT_MS) break;
  }
  return { ok: false, ms };
}
const HOSTILE = {
  "repeated link openers": "](" + "](!".repeat(BIG / 3),
  "link openers then a long space run": "](".repeat(BIG / 8) + " ".repeat(BIG * 3 / 4),
  "angle openers": "](<".repeat(BIG / 3),
};
for (const [name, text] of Object.entries(HOSTILE)) {
  const { ok, ms } = steady(() => [...markdownTargets(text)]);
  check(`extracting links from ${BIG / 1024} KiB of ${name} stays under ${LIMIT_MS} ms`, ok, `${ms.toFixed(1)} ms`);
}
{
  const { ok, ms } = steady(() => rewriteMarkdownTargets(HOSTILE["repeated link openers"], (x) => x));
  check(`rewriting ${BIG / 1024} KiB of repeated link openers stays under ${LIMIT_MS} ms`, ok, `${ms.toFixed(1)} ms`);
}
const WIKI_HOSTILE = {
  "wiki openers": "[".repeat(BIG),
  "wiki openers with labels": "[[a|".repeat(BIG / 4),
  "wiki openers with headings": "[[a#".repeat(BIG / 4),
  "wiki openers with a long label": "[[a|" + "[[b|".repeat(BIG / 8) + "x".repeat(BIG / 2),
};
for (const [name, text] of Object.entries(WIKI_HOSTILE)) {
  const { ok, ms } = steady(() => [...wikiLinkTargets(text)]);
  check(`extracting wiki links from ${BIG / 1024} KiB of ${name} stays under ${LIMIT_MS} ms`, ok, `${ms.toFixed(1)} ms`);
}
// Guards: these inputs were cheap before the change too, and must stay so.
for (const [name, text] of Object.entries({ "a reference line with a long tail": "[a]:" + " ".repeat(BIG), "bracket openers": "\n[".repeat(BIG / 2) })) {
  const { ok, ms } = steady(() => [...markdownTargets(text)]);
  check(`guard: extracting links from ${BIG / 1024} KiB of ${name} stays under ${LIMIT_MS} ms`, ok, `${ms.toFixed(1)} ms`);
}
// A long target is still a link, and a valid link after hostile text is still found.
check("a valid link after hostile text is still found", [...markdownTargets(HOSTILE["repeated link openers"] + " [ok](good.md)")].includes("good.md") && [...wikiLinkTargets(WIKI_HOSTILE["wiki openers with labels"] + "]] [[good]]")].includes("good"));
check("a 10,000-character target is still extracted", [...markdownTargets(`[a](${"p".repeat(10000)}.md)`)].length === 1);

console.log(`\n${pass}/${total} passed`);
process.exit(pass === total ? 0 : 1);
