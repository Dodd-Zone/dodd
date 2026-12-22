// Selftest for Markdown link extraction: node packages/core-lib/src/content-links.selftest.mjs
// The same matches as a slow reading of the rules on normal and random text, the former matches where the
// rules didn't change, and linear cost on hostile text.

import { markdownTargets, relativeMarkdownTarget, rewriteMarkdownTargets, wikiLinkTargets } from "./content-links.mjs";

let pass = 0;
let total = 0;
function check(name, cond, detail = "") {
  total++;
  if (cond) pass++;
  console.log(`${cond ? "OK  " : "FAIL"} ${name}${detail && !cond ? `  (${String(typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 400)})` : ""}`);
}

// The pattern this module used before the scanner. Where a text has no "(", "'" or "<", nothing changed.
const FORMER_INLINE = /(\]\()(<?)([^)\s>]+)(>?)((?:\s+"[^"]*")?\))/g;
const FORMER_REFERENCE = /^(\s{0,3}\[[^\]\n]+\]:\s*)(<?)(\S+?)(>?)(?=\s|$)/gm;
// What can't be an address after "]:": a link, an image, code. In <…> only "](" can't stand.
const isAddress = (angle, plain) => {
  const address = angle ?? plain ?? "";
  return address !== "" && !address.includes("](") && !(angle === undefined && /^(?:!?\[|`)/.test(address));
};
// A move leaves a definition with words after its address. Read char by char: nothing, or one title, with escapes,
// that no empty line cuts.
const titleOnly = (all, at, whole) => {
  let i = at + all.length;
  const blanks = () => { while (whole[i] === " " || whole[i] === "\t") i++; };
  blanks();
  const close = { '"': '"', "'": "'", "(": ")" }[whole[i]];
  if (close) {
    const from = i++;
    for (; i < whole.length && whole[i] !== close; i++) {
      if (whole[i] === "\\") i++;
      else if (close === ")" && whole[i] === "(") return false;
    }
    if (i >= whole.length || /\n[ \t]*\r?\n/.test(whole.slice(from, i))) return false;
    i++;
    blanks();
  }
  return /^(?:\r?\n|\r?$)/.test(whole.slice(i));
};
const formerTargets = (text) => [...[...text.matchAll(FORMER_INLINE)].map((m) => m[3]), ...[...text.matchAll(FORMER_REFERENCE)].map((m) => m[3]).filter((t) => isAddress(undefined, t))];
const formerRewrite = (text, rewrite) => text
  .replace(FORMER_INLINE, (all, open, lt, target, gt, close) => open + lt + rewrite(target) + gt + close)
  .replace(FORMER_REFERENCE, (all, open, lt, target, gt, at, whole) => (isAddress(undefined, target) && titleOnly(all, at, whole) ? open + lt + rewrite(target) + gt : all));

// A slow, plain reading of the rules: what an inline link is.
const CLOSING = /^(?:\)|\s+(?:"[^"]*"|'[^']*'|\([^()]*\))\))/;
function slowInline(text) {
  const found = [];
  const closes = (e) => CLOSING.exec(text.slice(e))?.[0].length;
  const link = (t, e) => (closes(e) === undefined ? undefined : { t, e, end: e + closes(e) });
  const paired = (t) => {
    let depth = 0, i = t;
    for (; i < text.length && !/[>\s]/.test(text[i]); i++) {
      if (text[i] === "(") depth++;
      else if (text[i] === ")" && !depth--) return i;
    }
    return depth ? -1 : i;
  };
  const plain = (t) => {
    const balanced = paired(t);
    const short = t + /^[^)>\s]*/.exec(text.slice(t))[0].length;
    for (const e of [balanced, short]) {
      if (e <= t) continue;
      const hit = link(t, e) ?? (text[e] === ">" && closes(e + 1) !== undefined ? { t, e, end: e + 1 + closes(e + 1) } : undefined);
      if (hit) return hit;
    }
  };
  for (let pos = 0, i = text.indexOf("]("); i !== -1; i = text.indexOf("](", pos)) {
    const s = i + 2;
    const angle = /^<([^<>\n]*)>/.exec(text.slice(s));
    let hit = angle && closes(s + angle[0].length) !== undefined ? { t: s + 1, e: s + 1 + angle[1].length, end: s + angle[0].length + closes(s + angle[0].length) } : undefined;
    hit ??= text[s] === "<" ? plain(s + 1) ?? plain(s) : plain(s);
    pos = hit ? hit.end : i + 1;
    if (hit && hit.e > hit.t) found.push(hit);
  }
  return found;
}
const REFERENCE = /^(\s{0,3}\[[^\]\n]+\]:[ \t]*(?:\r?\n[ \t]*)?)(?:(<)([^<>\n]*)(>)(?=\s|$)|(<?)(\S+?)(>?)(?=\s|$))/gm;
const slowTargets = (text) => [...slowInline(text).map((h) => text.slice(h.t, h.e)), ...[...text.matchAll(REFERENCE)].filter((m) => isAddress(m[3], m[6])).map((m) => m[3] ?? m[6])];
const slowRewrite = (text, rewrite) => {
  let out = "", last = 0;
  for (const { t, e } of slowInline(text)) {
    if ((text[t - 1] === "<" || text[t] === "<") && !(text[t - 1] === "<" && text[e] === ">")) continue;
    out += text.slice(last, t) + rewrite(text.slice(t, e));
    last = e;
  }
  return (out + text.slice(last)).replace(REFERENCE, (all, open, lt, angle, gt, lt2, target, gt2, at, whole) =>
    (!isAddress(angle, target) || !titleOnly(all, at, whole) ? all : lt ? open + lt + rewrite(angle) + gt : lt2 && !gt2 ? all : open + lt2 + rewrite(target) + gt2));
};
const tag = (t) => `<${t}>`;
const same = (text, targets = slowTargets, rewritten = slowRewrite) =>
  JSON.stringify([...markdownTargets(text)]) === JSON.stringify(targets(text)) && rewriteMarkdownTargets(text, tag) === rewritten(text, tag);

// --- normal Markdown
const NORMAL = [
  "See [the plan](plan/README.md) and [other](../x/y.md#sec) or ![img](pic.png \"A title\").",
  "[a](<spaced name.md>) [b](<c.md> \"t\") [c](d.md   \"two  words\")\n[e](f.md\n\"multi\nline\")",
  "[ref]: ./target.md\n  [other]: <with space.md> \"title\"\n[x]: http://example.com/a(b)c",
  "[a](foo(1).md) [b](a>b) [c](<>) [d](<) [e]() [f](#x) [g](https://x.y/z?q=1&r=2)",
  "](](a)](b \"c\" ](d \"e)\")](<f>) trailing ](",
  "`code [a](b.md)` and [nested [x](y.md)](z.md) and [t](u.md \"v\"w)",
];
for (const [i, text] of NORMAL.entries()) check(`normal markdown #${i + 1} gives the matches of the rules`, same(text), [[...markdownTargets(text)], slowTargets(text)]);
const targets = (text) => [...markdownTargets(text)].join("|");
check("a plain link and a titled link give their targets, in any of the three title forms", targets("[a](x.md) [b](<y.md>) [c](w.md \"t\") [d](v.md 't') [e](u.md (t))") === "x.md|y.md|w.md|v.md|u.md");
check("brackets in pairs belong to the address", targets("[a](paren(1).md) [b](a(b(c)).md#h(1)) ([c](d.md)) [e](f(.md)") === "paren(1).md|a(b(c)).md#h(1)|d.md|f(.md");
check("angle marks hold spaces and brackets, also in a reference", targets("[a](<y z.md>) [b](<c (1).md> 't')\n[r]: <with space.md>\n[s]: <plain.md> \"t\"") === "y z.md|c (1).md|with space.md|plain.md");
check("empty angle marks name nothing", targets("[a](<>)\n[r]: <>") === "");
check("rewrite keeps the brackets, angle marks and title", rewriteMarkdownTargets("[a](x.md \"t\") [b](<y z.md>)\n[r]: z.md\n[s]: <a b.md>", (t) => `N/${t}`) === "[a](N/x.md \"t\") [b](<N/y z.md>)\n[r]: N/z.md\n[s]: <N/a b.md>");
check("a definition's address may stand on the next line, never after an empty one", targets("[r]:\n  a.md\n[s]:\r\n b.md\n[t]:\n\n<c.md>") === "a.md|b.md", targets("[r]:\n  a.md\n[s]:\r\n b.md\n[t]:\n\n<c.md>"));
check("a rewrite says which targets stand in angle marks and leaves one after an open \"<\" alone", rewriteMarkdownTargets("[a](<b.md>) [c](d.md)\n[e]: <f.md>\n[g]: <h <i>>", (t, { angle }) => (angle ? "A" : "P")) === "[a](<A>) [c](P)\n[e]: <A>\n[g]: <h <i>>");
const notes = "[^1]: [paper](a.md)\n[S]: [paper title](b.md)\n[i]: ![x](p.png)\n[T]: `c.ts`\n[U]: <[draft].md>";
check("a definition whose address would be a link, an image or code has none", targets(notes) === "a.md|b.md|p.png|[draft].md", targets(notes));
check("and a rewrite leaves its label alone", rewriteMarkdownTargets(notes, () => "n.md") === "[^1]: [paper](n.md)\n[S]: [paper title](n.md)\n[i]: ![x](n.md)\n[T]: `c.ts`\n[U]: <n.md>", rewriteMarkdownTargets(notes, () => "n.md"));
const titles = '[a]: x.md "The \\"big\\" plan"\n[b]: y.md "a title\nthat goes on"\n[c]: z.md \'it\\\'s\'';
check("a title may hold escaped quotes and go on over lines", rewriteMarkdownTargets(titles, (t) => `N/${t}`) === titles.replace(/(\[.\]: )/g, "$1N/"), rewriteMarkdownTargets(titles, (t) => `N/${t}`));
check("relativeMarkdownTarget still resolves a local target",relativeMarkdownTarget("b/c.md#h", "a/x.md")?.resolved === "a/b/c.md" && relativeMarkdownTarget("https://x.y/z", "a/x.md") === undefined);

// --- random text over the characters that matter
let seed = 20261221;
const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
const ALPHABET = ["](", "](", "]", "(", ")", "<", ">", "\"", "'", " ", " ", "\t", "\n", "a", "b.md", "#", " ", " ", "[x]:", "[", "x"];
const random = (label, alphabet, compare, has) => {
  let mismatch = "", withLinks = 0;
  for (let n = 0; n < 40000 && !mismatch; n++) {
    let text = "";
    for (let k = rand() * 14 | 0; k >= 0; k--) text += alphabet[rand() * alphabet.length | 0];
    if (!compare(text)) mismatch = text;
    if (has(text).length) withLinks++;
  }
  check(`40,000 random strings give the ${label}`, !mismatch, JSON.stringify(mismatch));
  // (a definition with a link, an image or code behind "]:" holds no address, so fewer strings have one than "]:" suggests)
  check(`the random strings for the ${label} contain links to compare`, withLinks > 2500, String(withLinks));
};
random("matches and rewrites of the rules", ALPHABET, (text) => same(text), slowTargets);
// A "(" inside an address is where pairs now count; an empty line now ends a definition.
const inAddress = /\]\([^)>\s]*\(|\]:\s*\n\s*\n/;
random("former matches and rewrites where the rules didn't change", ALPHABET.filter((c) => !["(", "'", "<"].includes(c)), (text) => inAddress.test(text) || same(text, formerTargets, formerRewrite), formerTargets);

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
  "open brackets": "](" + "(".repeat(BIG),
  "bracket links": "](a(".repeat(BIG / 4),
  "titles never closed": "](a '".repeat(BIG / 5),
  "bracket titles never closed": "](a (".repeat(BIG / 5),
  "angle targets": "](<a> ".repeat(BIG / 6),
};
for (const [name, text] of Object.entries(HOSTILE)) {
  const { ok, ms } = steady(() => [...markdownTargets(text)]);
  check(`extracting links from ${BIG / 1024} KiB of ${name} stays under ${LIMIT_MS} ms`, ok, `${ms.toFixed(1)} ms`);
}
{
  const { ok, ms } = steady(() => rewriteMarkdownTargets(HOSTILE["repeated link openers"], (x) => x));
  check(`rewriting ${BIG / 1024} KiB of repeated link openers stays under ${LIMIT_MS} ms`, ok, `${ms.toFixed(1)} ms`);
}
for (const [name, line] of Object.entries({ "never closed": '[a]: x "\n', "with escapes": '[a]: x (\\)\n' })) {
  const text = line.repeat(BIG / line.length);
  const { ok, ms } = steady(() => rewriteMarkdownTargets(text, (x) => x));
  check(`rewriting ${BIG / 1024} KiB of definition titles ${name} stays under ${LIMIT_MS} ms`, ok, `${ms.toFixed(1)} ms`);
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
