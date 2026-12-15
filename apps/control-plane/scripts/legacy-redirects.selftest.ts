// Self-test: the old investigation workbench addresses redirect from next.config.mjs (before any route
// renders), to the same place the fallback pages and lib/investigation-routes.ts name.
// Run: node --import tsx scripts/legacy-redirects.selftest.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { INVESTIGATIONS_PATH, legacyInvestigationsTarget } from "../lib/investigation-routes";

void (async () => {
  const cfg = (await import("../next.config.mjs")).default as { redirects?: () => Promise<{ source: string; destination: string; permanent: boolean }[]> };
  const rules = (await cfg.redirects?.()) ?? [];
  let passed = 0;
  const failed: string[] = [];
  const check = (name: string, fn: () => void) => {
    try {
      fn();
      passed += 1;
      console.log(`  ok  ${name}`);
    } catch (err) {
      failed.push(name);
      console.log(`  FAIL  ${name}\n${String((err as Error)?.message ?? err).split("\n").slice(0, 8).join("\n")}`);
    }
  };

  check("lesson approval and the knowledge-update review redirect to Review, temporarily (Q84)", () => {
    const byDest = (d: string) => rules.filter((r) => r.destination === d);
    assert.deepEqual(byDest("/review/updates").map((r) => [r.source, r.permanent]), [["/library/project-context/updates", false]]);
    const lessons = byDest("/review/lessons") as { source: string; permanent: boolean; has?: { type: string; key: string; value: string }[] }[];
    assert.deepEqual(lessons.map((r) => [r.source, r.permanent, r.has]), [["/library/lessons", false, [{ type: "query", key: "tab", value: "pending" }]]], "only the Pending tab moves; the Lessons page stays");
    assert.deepEqual(byDest("/icon.svg").map((r) => [r.source, r.permanent]), [["/favicon.ico", false]], "a browser's habitual favicon request reaches the icon");
    assert.equal(rules.length, 5, "no other redirect");
  });

  check("both old addresses redirect to the workbench, temporarily (307)", () => {
    const inv = rules.filter((r) => r.destination === INVESTIGATIONS_PATH);
    assert.deepEqual(inv.map((r) => r.source).sort(), ["/investigations", "/library/investigations"]);
    for (const r of inv) {
      assert.equal(r.destination, INVESTIGATIONS_PATH);
      assert.equal(r.permanent, false);
    }
  });

  check("the fallback pages send the same place (query kept)", () => {
    assert.equal(legacyInvestigationsTarget({}), INVESTIGATIONS_PATH);
    assert.equal(legacyInvestigationsTarget({ slug: "a" }), `${INVESTIGATIONS_PATH}?slug=a`);
    for (const page of ["../app/investigations/page.tsx", "../app/library/investigations/page.tsx"]) {
      assert.match(readFileSync(new URL(page, import.meta.url), "utf8"), /redirect\(legacyInvestigationsTarget\(/);
    }
  });

  check("no loading.tsx sits on the old investigations route, which would stream a shell first", () => {
    assert.throws(() => readFileSync(new URL("../app/investigations/loading.tsx", import.meta.url), "utf8"), /ENOENT/);
  });

  console.log(`\nlegacy redirects selftest: ${passed} passed, ${failed.length} failed`);
  if (failed.length) {
    console.log(`failed: ${failed.join("; ")}`);
    process.exit(1);
  }
})();
