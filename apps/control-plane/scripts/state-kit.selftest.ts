// Self-test: the state kit (components/ui/StateBlocks.tsx), rendered to
// static markup. Checks what each block promises:
//   - every block is a named group, status or alert (aria-labelledby points at
//     its visible title) and its chip is an icon plus a word;
//   - loading is a busy status whose skeleton is hidden from assistive tech;
//   - error is an alert that names its source, and empty and error never share
//     a tone, so a failed read cannot look like a real zero;
//   - partial lists each part's outcome in words.
// Run: node --import tsx scripts/state-kit.selftest.ts
import assert from "node:assert/strict";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";

void (async () => {
(globalThis as { React?: unknown }).React = await import("react");
const { LoadingBlock, EmptyBlock, ErrorBlock, PartialBlock } = await import("../components/ui/StateBlocks");

let passed = 0;
const failed: string[] = [];
const check = (name: string, fn: () => void) => {
  try {
    fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (err) {
    failed.push(name);
    console.log(`  FAIL  ${name}\n${String((err as Error)?.message ?? err).split("\n").slice(0, 12).join("\n")}`);
  }
};
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);
const named = (m: string) => {
  const id = m.match(/aria-labelledby="([^"]+)"/)?.[1];
  assert.ok(id, "aria-labelledby set");
  assert.match(m, new RegExp(`<p id="${id}" class="st-title">`));
};

check("LoadingBlock: a busy status with a hidden skeleton and a name", () => {
  const m = html(h(LoadingBlock, { title: "Reading the diff", detail: "Validating base states", rows: 3 }));
  assert.match(m, /role="status"[^>]*aria-busy="true"|aria-busy="true"[^>]*role="status"/);
  named(m);
  assert.match(m, /Reading the diff/);
  assert.match(m, /Validating base states/);
  assert.match(m, /<div class="st-skel" aria-hidden="true">(<span class="a-skel"[^>]*><\/span>){3}<\/div>/);
  assert.match(m, /class="st-chip"><svg[^>]*aria-hidden="true"[\s\S]*<\/svg>Loading</);
});

check("LoadingBlock: rows are clamped to 1..6", () => {
  assert.equal((html(h(LoadingBlock, { rows: 0 })).match(/a-skel/g) ?? []).length, 1);
  assert.equal((html(h(LoadingBlock, { rows: 50 })).match(/a-skel/g) ?? []).length, 6);
});

check("EmptyBlock: neutral, named, says what is empty, offers the action it is given", () => {
  const m = html(h(EmptyBlock, { title: "No pending reviews", actions: h("a", { href: "/review?tab=history" }, "View history") }, "All proposals are resolved."));
  assert.match(m, /data-state="empty" data-tone="neutral"/);
  assert.match(m, /role="group"/);
  named(m);
  assert.match(m, /All proposals are resolved\./);
  assert.match(m, /class="st-actions"><a href="\/review\?tab=history">View history<\/a>/);
  assert.doesNotMatch(html(h(EmptyBlock, { title: "No tasks" })), /st-actions/, "no invented action");
});

check("ErrorBlock: an alert in the danger tone that names its source", () => {
  const m = html(h(ErrorBlock, { title: "Tasks could not be read", source: "content/tasks" }, "The files are unchanged."));
  assert.match(m, /data-state="error" data-tone="danger"/);
  assert.match(m, /role="alert"/);
  named(m);
  assert.match(m, /Source: <code>content\/tasks<\/code>/);
  assert.match(m, /Could not load/);
  assert.doesNotMatch(html(h(ErrorBlock, { title: "x" })), /Source:/);
});

check("empty and error never share a tone or a role", () => {
  const e = html(h(EmptyBlock, { title: "x" }));
  const r = html(h(ErrorBlock, { title: "x" }));
  assert.notEqual(e.match(/data-tone="(\w+)"/)![1], r.match(/data-tone="(\w+)"/)![1]);
  assert.doesNotMatch(e, /role="alert"/);
});

check("PartialBlock: a status with each part's outcome in words", () => {
  const m = html(h(PartialBlock, {
    title: "1 written, 1 failed, 1 not attempted",
    items: [
      { name: "a.md", outcome: "Written", tone: "ok" },
      { name: "b.md", outcome: "Failed (file lock)", tone: "danger" },
      { name: "c.md", outcome: "Not attempted" },
    ],
  }));
  assert.match(m, /data-state="partial" data-tone="danger"/);
  assert.match(m, /role="status"/);
  named(m);
  assert.equal((m.match(/<li /g) ?? []).length, 3);
  for (const word of ["Written", "Failed (file lock)", "Not attempted"]) assert.match(m, new RegExp(`</svg>${word.replace(/[()]/g, "\\$&")}</span>`));
  assert.doesNotMatch(html(h(PartialBlock, { title: "x" })), /st-items/);
});

check("PartialBlock: coral when a part failed (frame 0022), amber when none did", () => {
  const failed = html(h(PartialBlock, { title: "x", items: [{ name: "a", outcome: "Failed", tone: "danger" }] }));
  const held = html(h(PartialBlock, { title: "x", items: [{ name: "a", outcome: "Not attempted" }] }));
  assert.match(failed, /data-state="partial" data-tone="danger"/);
  assert.match(held, /data-state="partial" data-tone="warn"/);
});

console.log(`\nstate kit selftest: ${passed} passed, ${failed.length} failed`);
if (failed.length) {
  console.log(`failed: ${failed.join("; ")}`);
  process.exit(1);
}
})();
