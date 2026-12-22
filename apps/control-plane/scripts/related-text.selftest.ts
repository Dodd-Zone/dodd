// Self-test: the text of a "## Related" list (lib/related-text.ts), for the note editor and "Link from".
// The former code of each function is kept here as a reference: the same text comes out for every body,
// blanks between words are never changed, and the cost is linear in the text.
// Run: node --import tsx scripts/related-text.selftest.ts
import assert from "node:assert/strict";
import { withoutLink, withRelated, withRelatedLine } from "../lib/related-text";
import { scaling } from "../../../packages/core-lib/src/scaling-cost.mjs";

const RELATED = /^##\s+Related\s*$/i;
function formerHeading(lines: string[]): boolean {
  for (let i = lines.length - 1; i >= 0; i--) {
    if (RELATED.test(lines[i])) return true;
    if (/^#{1,2}\s/.test(lines[i])) break;
  }
  return false;
}
function formerLine(raw: string, line: string): string {
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  const text = raw.replace(/\s+$/, "");
  return formerHeading(text.split(/\r?\n/)) ? `${text}${eol}${line}${eol}` : `${text}${eol}${eol}## Related${eol}${eol}${line}${eol}`;
}
function formerRelated(body: string, link: string): string {
  const text = body.replace(/\s+$/, "");
  if (formerHeading(text.split("\n"))) return `${text}\n- ${link}\n`;
  return `${text}${text ? "\n\n" : ""}## Related\n\n- ${link}\n`;
}
function formerWithout(body: string, raw: string): string {
  const lines = body.split("\n");
  const i = lines.findIndex((l) => l.includes(raw));
  if (i < 0) return body;
  if (lines[i].trim().replace(/^[-*]\s+/, "") === raw) lines.splice(i, 1);
  else lines[i] = lines[i].replace(raw, "").replace(/\s{2,}/g, " ");
  return lines.join("\n").replace(/## Related\s*$/i, "").replace(/\s+$/, "\n");
}

let seed = 20261222;
const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
const LINK = "[[inbox/a|A note]]";
const PIECES = ["## Related", "## related", "## RELATED\n", "##  Related", "### Related", "# Top\n", "## Other\n", "\n## Related\n\n", `- ${LINK}\n`, `- ${LINK}`, `see ${LINK}  now`, `* ${LINK}\n`, "- [[b]]\n",
  "two  words", "a", " ", "\t", "\n", "\n", "\r\n", "\r", "\u00a0", "\ufeff", "\u2028", "\u3000"];
let passed = 0;
const check = (name: string, fn: () => void) => { fn(); passed++; console.log(`  ok  ${name}`); };

check("60,000 generated bodies give the former text, with and without a list at the end", () => {
  let emptied = 0;
  let added = 0;
  for (let n = 0; n < 60000; n++) {
    let body = "";
    for (let k = (rand() * 12) | 0; k >= 0; k--) body += PIECES[(rand() * PIECES.length) | 0];
    const without = withoutLink(body, LINK);
    assert.equal(without, formerWithout(body, LINK), JSON.stringify(body));
    assert.equal(withRelated(body, LINK), formerRelated(body, LINK), JSON.stringify(body));
    assert.equal(withRelatedLine(body, `- ${LINK}`), formerLine(body, `- ${LINK}`), JSON.stringify(body));
    if (/## Related\s*$/i.test(body.replace(`- ${LINK}`, "")) && without !== body) emptied++;
    if (formerHeading(body.split("\n"))) added++;
  }
  assert.ok(emptied > 500 && added > 5000, `${emptied}, ${added}`);
});

check("taking out the last link removes the heading in any case and leaves one newline", () => {
  for (const heading of ["## Related", "## related", "## RELATED"]) assert.equal(withoutLink(`Two  words\n\n${heading}\n\n- ${LINK}\n`, LINK), "Two  words\n");
  assert.equal(withoutLink(`Two  words\n\n## Related\n\n- [[b]]\n- ${LINK}\n\n\n`, LINK), "Two  words\n\n## Related\n\n- [[b]]\n");
  assert.equal(withoutLink(`- ${LINK}\ntext`, LINK), "text");
});

const ends = (n: number) => `a${" ".repeat(n)}b`;
for (const [name, fn] of [["withRelatedLine", (s: string) => withRelatedLine(s, "- x")], ["withRelated", (s: string) => withRelated(s, "x")], ["withoutLink", (s: string) => withoutLink(`${s}\nx`, "x")]] as const) {
  const r = scaling(fn, ends, 1 << 12);
  check(`${name}: cost scales linearly (${r.text})`, () => assert.ok(r.linear));
}
for (const [name, fn] of [["withRelatedLine", (s: string) => formerLine(s, "- x")], ["withRelated", (s: string) => formerRelated(s, "x")], ["withoutLink", (s: string) => formerWithout(`${s}\nx`, "x")]] as const) {
  const r = scaling(fn, ends, 1 << 10, 9);
  check(`${name}: the same check fails on the former code (${r.text})`, () => assert.ok(!r.linear));
}

console.log(`related-text: ${passed} checks passed`);
