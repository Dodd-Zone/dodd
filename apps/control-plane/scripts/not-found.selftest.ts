// Self-test: the 404 page (app/not-found.tsx, components/shell/NotFoundView.tsx), rendered to static markup. It is inside the shell, so it
// needs a heading, a way out and words (not Next's unreadable default), and an unknown address must not
// look like a failed read: it is the kit's empty state. In a browser: e2e/specs/45-error-pages.spec.mjs.
// Run: node --import tsx scripts/not-found.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";

void (async () => {
  (globalThis as { React?: unknown }).React = await import("react");
  const { NotFoundView } = await import("../components/shell/NotFoundView");
  const { PathnameContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
  const at = (address: string) => renderToStaticMarkup(h(PathnameContext.Provider, { value: address }, h(NotFoundView)));
  const m = at("/taks");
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
    assert.match(m, /<h1>Page not found<\/h1>/);
  });
  check("one sentence that names the address, not a failed read", () => {
    assert.match(m, /class="dodd-empty/);
    assert.doesNotMatch(m, /role="alert"|data-tone="error"/);
    assert.match(m, /There is no page at “\/taks”: it may have moved, or the address has a typing error\./);
    assert.doesNotMatch(m, /pack/i, "the generic 404 says nothing of packs; the pack-not-found page has that wording");
  });
  check("one way out and no second menu", () => {
    assert.deepEqual([...m.matchAll(/<a [^>]*href="([^"]+)"/g)].map((a) => a[1]), ["/"]);
    assert.match(m, /Go to Overview/);
    assert.doesNotMatch(m, /<nav/);
  });
  check("an address is shown as it is read, and not whole when it is long", () => {
    assert.match(at("/caf%C3%A9%20one"), /“\/café one”/);
    assert.match(at("/%E0%A4%A"), /“\/%E0%A4%A”/, "one that can't be read stays as it was typed");
    assert.match(at("/%3Cb%3E"), /“\/&lt;b&gt;”/);
    assert.match(at(`/${"a".repeat(200)}`), /“\/a{58}…”/);
    assert.match(at("/" + "😀".repeat(80)), /“\/(?:😀){58}…”/u, "no sign is cut in two");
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
