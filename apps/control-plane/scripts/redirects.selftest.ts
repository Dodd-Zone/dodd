// Self-test: the redirect table (lib/redirects.mjs), followed with Next's own matcher and destination builder.
// Checks:
//   - every old address opens what replaced it, and the pages that exist answer for themselves;
//   - each address ends on a page that exists, in one step, with a temporary redirect.
// Run: node --import tsx scripts/redirects.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { step, type Rule } from "./lib/redirect-step";

const APP = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "app");

const routes = (function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === "api" ? [] : walk(path.join(dir, e.name))) : e.name === "page.tsx" || e.name === "route.ts" ? [path.relative(APP, path.join(dir, e.name)).split(path.sep).join("/")] : []));
})(APP);
/** Whether a page or a route outside the API serves the pathname. */
const served = (pathname: string) =>
  routes.some((f) => new RegExp(`^/${f.replace(/\/?(page\.tsx|route\.ts)$/, "").split("/").filter((s) => s && !/^\(.*\)$/.test(s)).map((s) => (/^\[\.\.\./.test(s) ? ".+" : /^\[/.test(s) ? "[^/]+" : s)).join("/")}$`).test(pathname));

/** [address, where it ends]; "" stays where it is. */
const ADDRESSES: [string, string][] = [
  ["/tasks", ""],
  ["/overview", "/"],
  ["/today", "/"],
  ["/today?task=T-1", "/?task=T-1"],
  ["/knowledge", "/library"],
  ["/work", ""],
  ["/tasks/settings", ""],
  ["/tasks/T-0008", ""],
  ["/missions/2026-12-03-orbit", ""],
  ["/library/item/missions/2026-12-03-orbit/README.md", ""],
  ["/review", ""],
  ["/review?tab=history&item=question:Q1", ""],
  ["/review/question/Q-1", ""],
  ["/review/lesson/quote-paths", ""],
  ["/review/candidate/c1", ""],
  ["/review/candidate/log%3Amissions%2Fa%2Fsummary.md%23draft-1f", ""],
  ["/review/update/ATLAS/p-1", ""],
  ["/review/activation/skills", ""],
  ["/review/proposal/p1", ""],
  ["/review/inbound/github/acme/app/12", ""],
  ["/review/feedback/f-1", ""],
  ["/system", ""],
  ["/system?tab=jobs&job=x", ""],
  ["/system?tab=versions", ""],
  ["/system?tab=versions&pack=notes", ""],
  ["/library/lessons", ""],
  ["/library/lessons?tab=pending", "/review?tab=pending&kind=lesson"],
  ["/library/lessons?tab=queue", "/review?tab=queue&kind=candidate"],
  ["/library/lessons?tab=queue&candidate=c1", "/review?tab=queue&candidate=c1&kind=candidate&item=candidate%3Ac1"],
  ["/library/lessons?candidate=c1", "/review?candidate=c1&kind=candidate&item=candidate%3Ac1"],
  // As the intake names them.
  ["/library/lessons?candidate=log%3Amissions%2Fa%2Fsummary.md%23draft-1f", "/review?candidate=log%3Amissions%2Fa%2Fsummary.md%23draft-1f&kind=candidate&item=candidate%3Alog%3Amissions%2Fa%2Fsummary.md%23draft-1f"],
  ["/review/lessons", "/review?kind=lesson"],
  ["/review/lessons?lesson=quote-paths", "/review?lesson=quote-paths&kind=lesson&item=lesson%3Aquote-paths"],
  // Their own routes answer, since only the workspace says which project is meant and what of a group waits: scripts/review-old-addresses.selftest.ts.
  ["/review/updates", ""],
  ["/review/updates?project=ATLAS&proposalId=p-1", ""],
  ["/library/project-context/updates", "/review/updates"],
  ["/library/project-context/updates?project=ATLAS&proposalId=p-1", "/review/updates?project=ATLAS&proposalId=p-1"],
  ["/review/activation", ""],
  ["/review/activation?group=skill%3Aagents%2Fatlas", ""],
  ["/library/next", "/tasks"],
  ["/library/knowledge", "/library/health#health-knowledge"],
  // Its own route answers, since only the workspace says which project is meant: no row may take it first.
  ["/library/project-context", ""],
  ["/library/project-context?project=ATLAS&sourceId=s1", ""],
  ["/library/project-context?project=atlas", ""],
  ["/sessions", ""],
  ["/sessions/codex", "/sessions?where=codex"],
  ["/sessions/codex?id=s-1", "/sessions?id=s-1&where=codex&session=codex%3As-1"],
  ["/sessions/claude", "/sessions?where=claude-code"],
  ["/sessions/claude?id=s-1", "/sessions?id=s-1&session=claude-code%3As-1"],
  ["/status", "/system?tab=versions"],
  ["/packs", "/system?tab=versions"],
  ["/packs?pack=notes", "/system?pack=notes&tab=versions"],
  ["/packs/notes", "/system?tab=versions&pack=notes"],
  ["/packs/notes/overview", ""],
  ["/pulse?job=notes-digest", ""],
];

void (async () => {
  const cfg = (await import("../next.config.mjs")).default as unknown as { redirects: () => Promise<Rule[]> };
  let failed = 0;
  const check = (name: string, fn: () => void) => {
    try {
      fn();
      console.log(`  ok  ${name}`);
    } catch (err) {
      failed += 1;
      console.log(`  FAIL  ${name}\n${String((err as Error)?.message ?? err).split("\n").slice(0, 20).join("\n")}`);
    }
  };

  const now = await cfg.redirects();
  check("an old address opens what replaced it, and today's pages stay", () => {
    const wrong: string[] = [];
    for (const [address, expected] of ADDRESSES) {
      const to = step(now, address);
      if ((to ?? "") !== expected) wrong.push(`${address}: ${to ?? "stays"}, expected ${expected || "stays"}`);
      const end = to ?? address;
      if (!served(new URL(end, "http://dodd.invalid").pathname)) wrong.push(`${address}: no page at ${end}`);
      if (to && step(now, to)) wrong.push(`${address}: ${to} redirects again`);
    }
    assert.deepEqual(wrong, []);
  });
  check("the pages that Review replaced are gone", () => {
    for (const old of ["lessons", "updates", "activation"]) assert.ok(!routes.includes(`review/${old}/page.tsx`), `${old} is back`);
  });
  check("the page of the ideas is gone, and its address leads nowhere", () => {
    assert.ok(!served("/library/proposals"));
    for (const address of ["/library/proposals", "/library/proposals?idea=p1"]) assert.equal(step(now, address), null, address);
  });
  check("every redirect is temporary, and a browser's habitual favicon request reaches the icon", () => {
    for (const r of now) assert.equal(r.permanent, false, r.source);
    assert.equal(step(now, "/favicon.ico"), "/icon.svg");
  });

  console.log(`\nredirects selftest: ${failed ? `${failed} FAILED` : "ok"}`);
  if (failed) process.exit(1);
})();
