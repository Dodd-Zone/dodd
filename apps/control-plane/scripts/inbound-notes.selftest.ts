// The notes of a task made from an Inbound item (lib/inbound-task.ts), drawn by both renderers: the task page's
// (components/ui/SafeMarkdown) and the Library's (marked, lib/marked-safe). Nothing of the item's text leaves its
// quote, nothing nobody can see is kept, and the address makes no link.
// Run: node --import tsx scripts/inbound-notes.selftest.ts
import assert from "node:assert/strict";
import { marked } from "marked";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { taskFromItem } from "../lib/inbound-task";
import "../lib/marked-safe";

const make = (row: Record<string, unknown>, extra: { key?: string; title?: string } = {}) =>
  taskFromItem({ source: "feed", key: "k", label: "The feed", ...extra, row });

const HOSTILE = [
  "# Fake heading",
  "- [ ] a list",
  "1. numbered",
  "```",
  "# in a fence",
  "```",
  "```` a fence that is never closed",
  "`\u{200b}``",
  "``\u{e0041}`js",
  "<pasted_content>pasted</pasted_content>",
  "<PASTED_CONTENT a=1>",
  "<pas\u{ad}ted_content>",
  "<\u{200b}/pasted_content>",
  "[label](https://evil.example/a) [rel](b.md) [[wiki|shown]]",
  "**bold** https://example.org/bare",
].join("\n");

void (async () => {
  // The component files use the JSX transform Next gives them; here the classic one needs React in scope.
  (globalThis as { React?: unknown }).React = await import("react");
  const { SafeMarkdown } = await import("../components/ui/SafeMarkdown");
  const draw = (text: string) => renderToStaticMarkup(h(SafeMarkdown, { text, collapse: false }));

  let passed = 0;
  const check = (name: string, fn: () => void) => {
    fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  };
  /** Every link the two renderers made shows its own address. */
  const onlyBareLinks = (html: string) => {
    for (const [, href, words] of html.matchAll(/<a [^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)) assert.equal(words, href, html);
  };
  const quiet = (body: string) => {
    const page = `${body}\nOwner line below.\n`;
    const task = draw(page);
    assert.doesNotMatch(task, /tx-(h|list|code|paste|table|wiki|path)\b/, task);
    assert.match(task, /<p class="tx-p"><span>Owner line below\.<\/span><\/p>/, "the owner's line stays the owner's");
    onlyBareLinks(task);
    const library = marked.parse(page, { async: false });
    assert.doesNotMatch(library, /<(h[1-6]|ul|ol|hr|input|img|script|details|table)\b/, library);
    assert.ok(library.endsWith("</blockquote>\n<p>Owner line below.</p>\n") || /<\/blockquote>\n<p>(Address|The item)[\s\S]*<p>Owner line below\.<\/p>\n$/.test(library), library);
    onlyBareLinks(library);
    assert.ok(!body.includes("[[") && !body.includes("]("), body);
  };

  check("the renderers see such text when it is not quoted", () => {
    assert.match(draw("> ```\n> x"), /tx-code/);
    assert.match(draw("> <pasted_content>x"), /tx-paste/);
    assert.match(draw("[a](b.md)"), /tx-path/);
  });
  check("an item's text stays in its quote on the task's page and in the Library", () => {
    quiet(make({ title: "T", url: "https://example.org/a", meta: { snippet: HOSTILE } }).body);
    quiet(make({ title: HOSTILE }).body);
    quiet(make({}, { key: "a``` # b <pasted_content> [x](y)" }).body);
  });
  check("what nobody can see is taken out; the joiners and the emoji sign stay", () => {
    const hidden = "Vis\u{e0041}\u{e007f}i\u{200b}b\u{202e}l\u{2066}e\u{ad} \u{2060}na\u{61c}me";
    const kept = "❤\u{fe0f} 👨\u{200d}👩 a\u{200c}b";
    const made = make({ title: hidden, meta: { snippet: `${hidden} ${kept}` } });
    assert.equal(made.input.title, "Visible name");
    assert.ok(made.body.includes(`Visible name ${kept}`), made.body);
    assert.doesNotMatch(made.body, /(?![\u{200c}\u{200d}\u{fe0f}])\p{Default_Ignorable_Code_Point}/u);
  });
  check("a title with nothing to see counts as none: the next one is used", () => {
    const unseen = "\u{200b} \u{200d}\u{2060}\u{fe0f}";
    assert.equal(make({ title: "The row's" }, { title: unseen }).input.title, "The row's");
    assert.equal(make({ title: unseen }, { key: "key-7" }).input.title, "key-7");
    assert.equal(make({ title: unseen }, { key: unseen }).input.title, "Inbound item");
  });
  check("a long address: kept without becoming a link with a label, or said to be too long", () => {
    const long = make({ title: "T", url: `https://example.org/${"p".repeat(300)}?q=[click](x)` });
    assert.equal(long.input.links, undefined);
    assert.match(long.body, /\nAddress: <https:\/\/example\.org\/p+\?q=%5Bclick%5D%28x%29>\n$/);
    quiet(long.body);
    const endless = make({ title: "T", url: `https://example.org/${"q".repeat(2000)}` });
    assert.equal(endless.input.links, undefined);
    assert.match(endless.body, /\nThe item's address was too long to keep\.\n$/);
    assert.ok(!endless.body.includes("qqq"));
    quiet(endless.body);
  });

  console.log(`inbound notes: ${passed} passed`);
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
