// Self-test: the 404 page (app/not-found.tsx), rendered to static markup. It is inside the shell, so it
// needs a heading, a way out and words (not Next's unreadable default), and an unknown address must not
// look like a failed read: it is the state kit's empty block.
// Run: node --import tsx scripts/not-found.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";

void (async () => {
  (globalThis as { React?: unknown }).React = await import("react");
  const { default: NotFound } = await import("../app/not-found");
  const m = renderToStaticMarkup(h(NotFound));
  let failed = 0;
  const check = (name: string, fn: () => void) => {
    try {
      fn();
      console.log(`  ok  ${name}`);
    } catch (e) {
      failed += 1;
      console.log(`  FAIL ${name}: ${(e as Error).message}`);
    }
  };
  check("one heading, the page frame's", () => {
    assert.equal((m.match(/<h1[ >]/g) ?? []).length, 1);
    assert.match(m, /<h1 class="pf-title">Page not found<\/h1>/);
  });
  check("an empty block says no page matches, not that a read failed", () => {
    assert.match(m, /data-state="empty"/);
    assert.doesNotMatch(m, /data-state="error"/);
    assert.match(m, /This address does not match a page/);
    assert.doesNotMatch(m, /pack/i, "the generic 404 says nothing of packs; the pack-not-found page has that wording");
  });
  check("a way out: Today, and each destination", () => {
    assert.match(m, /href="\/"[^>]*><span>Go to Today<\/span>/);
    for (const [href, label] of [["/tasks", "Work"], ["/review", "Review"], ["/library", "Knowledge"], ["/sessions", "Activity"], ["/system", "System"]]) {
      assert.match(m, new RegExp(`href="${href}"[^>]*><span>${label}</span>`), label);
    }
    assert.match(m, /<nav aria-label="Places"/);
  });
  check("a missing roadmap answers 404: no loading boundary wraps the slug route", () => {
    // A loading.tsx above roadmaps/[slug] streams the page as 200 before notFound() runs (B14);
    // the list's loading lives in the (list) route group, as projects/(directory) does.
    assert.equal(fs.existsSync(new URL("../app/roadmaps/loading.tsx", import.meta.url)), false);
    assert.equal(fs.existsSync(new URL("../app/roadmaps/[slug]/loading.tsx", import.meta.url)), false);
    assert.equal(fs.existsSync(new URL("../app/roadmaps/(list)/loading.tsx", import.meta.url)), true);
    assert.match(fs.readFileSync(new URL("../app/roadmaps/[slug]/page.tsx", import.meta.url), "utf8"), /notFound\(\)/);
  });
  console.log(`\nnot found: ${failed ? "FAILED" : "ok"}`);
  if (failed) process.exit(1);
})();
