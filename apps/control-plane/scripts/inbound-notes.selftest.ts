// The notes of a task made from an Inbound item (lib/inbound-task.ts): nothing nobody can see is kept, and the
// address makes no link. That the item's text stays in its quote when it is drawn: inbound-promote.selftest.ts.
// Run: node --import tsx scripts/inbound-notes.selftest.ts
import assert from "node:assert/strict";
import test from "node:test";
import { taskFromItem } from "../lib/inbound-task";
import { ENDLESS_ADDRESS, LONG_ADDRESS } from "./inbound-hostile";

const make = (row: Record<string, unknown>, extra: { key?: string; title?: string } = {}) =>
  taskFromItem({ source: "feed", key: "k", label: "The feed", ...extra, row });

test("what nobody can see is taken out; the joiners and the emoji sign stay", () => {
  const hidden = "Vis\u{e0041}\u{e007f}i\u{200b}b\u{202e}l\u{2066}e\u{ad} \u{2060}na\u{61c}me";
  const kept = "❤\u{fe0f} 👨\u{200d}👩 a\u{200c}b";
  const made = make({ title: hidden, meta: { snippet: `${hidden} ${kept}` } });
  assert.equal(made.input.title, "Visible name");
  assert.ok(made.body.includes(`Visible name ${kept}`), made.body);
  assert.doesNotMatch(made.body, /(?![\u{200c}\u{200d}\u{fe0f}])\p{Default_Ignorable_Code_Point}/u);
});
test("a title with nothing to see counts as none: the next one is used", () => {
  const unseen = "\u{200b} \u{200d}\u{2060}\u{fe0f}";
  assert.equal(make({ title: "The row's" }, { title: unseen }).input.title, "The row's");
  assert.equal(make({ title: unseen }, { key: "key-7" }).input.title, "key-7");
  assert.equal(make({ title: unseen }, { key: unseen }).input.title, "Inbound item");
});
test("a long address: kept without becoming a link with a label, or said to be too long", () => {
  const long = make({ title: "T", url: LONG_ADDRESS });
  assert.equal(long.input.links, undefined);
  assert.match(long.body, /\nAddress: <https:\/\/example\.org\/p+\?q=%5Bclick%5D%28x%29>\n$/);
  const endless = make({ title: "T", url: ENDLESS_ADDRESS });
  assert.equal(endless.input.links, undefined);
  assert.match(endless.body, /\nThe item's address was too long to keep\.\n$/);
  assert.ok(!endless.body.includes("qqq"));
});
