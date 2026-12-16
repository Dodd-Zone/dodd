// Self-test: the redirects next.config.mjs answers before any route renders.
// Run: node --import tsx scripts/legacy-redirects.selftest.ts
import assert from "node:assert/strict";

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
    assert.equal(rules.length, 3, "no other redirect");
  });

  console.log(`\nlegacy redirects selftest: ${passed} passed, ${failed.length} failed`);
  if (failed.length) {
    console.log(`failed: ${failed.join("; ")}`);
    process.exit(1);
  }
})();
