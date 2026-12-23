// The notes of a task made from an Inbound item (lib/inbound-task.ts) on the task's page
// (components/ui/SafeMarkdown): nothing of the item's text leaves its quote, nothing nobody can see is kept, and the
// address makes no link. The Library's drawing of the same items: inbound-promote.selftest.ts.
// Run: node --import tsx scripts/inbound-notes.selftest.ts
import assert from "node:assert/strict";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { taskFromItem } from "../lib/inbound-task";
import { ENDLESS_ADDRESS, HOSTILE, HOSTILE_ITEMS, LONG_ADDRESS } from "./inbound-hostile";

const make = (row: Record<string, unknown>, extra: { key?: string; title?: string } = {}) =>
  taskFromItem({ source: "feed", key: "k", label: "The feed", ...extra, row });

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
  const quiet = (body: string) => {
    const task = draw(`${body}\nOwner line below.\n`);
    assert.doesNotMatch(task, /tx-(h|list|code|paste|table|wiki|path)\b/, task);
    assert.match(task, /<p class="tx-p"><span>Owner line below\.<\/span><\/p>/, "the owner's line stays the owner's");
    // Every link shows its own address.
    for (const [, href, words] of task.matchAll(/<a [^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)) assert.equal(words, href, task);
    assert.ok(!body.includes("[[") && !body.includes("]("), body);
  };

  check("the renderer sees such text when it is not quoted", () => {
    assert.match(draw("> ```\n> x"), /tx-code/);
    assert.match(draw("> <pasted_content>x"), /tx-paste/);
    assert.match(draw("[a](b.md)"), /tx-path/);
  });
  check("an item's text stays in its quote on the task's page", () => {
    for (const item of HOSTILE_ITEMS) quiet(make(item.row, item.key ? { key: item.key } : {}).body);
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
    const long = make({ title: "T", url: LONG_ADDRESS });
    assert.equal(long.input.links, undefined);
    assert.match(long.body, /\nAddress: <https:\/\/example\.org\/p+\?q=%5Bclick%5D%28x%29>\n$/);
    quiet(long.body);
    const endless = make({ title: "T", url: ENDLESS_ADDRESS });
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
