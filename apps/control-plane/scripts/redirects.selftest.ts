// Self-test: the redirect table (lib/redirects.mjs), followed with Next's own matcher and destination builder.
// Checks:
//   - today, every new address of the redesign opens the page that shows the same record now, and the pages that
//     exist answer for themselves;
//   - once the new pages exist and the old ones are gone, every old address opens what replaced it;
//   - in both worlds each address ends on a page that exists, in one step, with a temporary redirect.
// Run: node --import tsx scripts/redirects.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { getPathMatch } = require("next/dist/shared/lib/router/utils/path-match");
const { matchHas, prepareDestination } = require("next/dist/shared/lib/router/utils/prepare-destination");
const APP = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "app");

type Rule = { source: string; destination: string; permanent: boolean; has?: { type: string; key: string; value?: string }[] };

/** One step through the rules, as Next's router takes it: the new address, or null. */
function step(rules: Rule[], address: string): string | null {
  const url = new URL(address, "http://dodd.invalid");
  const query = Object.fromEntries(url.searchParams);
  for (const r of rules) {
    let params = getPathMatch(r.source, { strict: true, removeUnnamedParams: true, sensitive: false })(url.pathname);
    if (params && r.has) {
      const found = matchHas({ headers: {} }, query, r.has);
      params = found && { ...params, ...found };
    }
    if (!params) continue;
    const { parsedDestination: d } = prepareDestination({ appendParamsToQuery: false, destination: r.destination, params, query });
    const q = new URLSearchParams(d.query as Record<string, string>).toString();
    return d.pathname + (q ? `?${q}` : "");
  }
  return null;
}

const routes = (function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === "api" ? [] : walk(path.join(dir, e.name))) : e.name === "page.tsx" ? [path.relative(APP, path.join(dir, e.name)).split(path.sep).join("/")] : []));
})(APP);
/** Whether a page file serves the pathname. */
const served = (files: string[], pathname: string) =>
  files.some((f) => new RegExp(`^/${f.replace(/\/?page\.tsx$/, "").split("/").filter((s) => s && !/^\(.*\)$/.test(s)).map((s) => (/^\[\.\.\./.test(s) ? ".+" : /^\[/.test(s) ? "[^/]+" : s)).join("/")}$`).test(pathname));

/** [address, where it ends today, where it ends after the redesign]; "" stays where it is. */
const ADDRESSES: [string, string, string][] = [
  ["/tasks", "", ""],
  ["/tasks/settings", "", ""],
  ["/tasks/T-0008", "", ""],
  ["/missions/2026-12-03-orbit", "/missions?mission=2026-12-03-orbit", ""],
  ["/library/item/missions/2026-12-03-orbit/README.md", "/library?item=missions%2F2026-12-03-orbit%2FREADME.md", ""],
  ["/review", "", ""],
  ["/review?tab=history&item=question:Q1", "", ""],
  ["/review/question/Q-1", "/?question=Q-1", ""],
  ["/review/lesson/quote-paths", "/review/lessons?lesson=quote-paths", ""],
  ["/review/candidate/c1", "/review?kind=candidate&item=candidate%3Ac1", ""],
  ["/review/update/ATLAS/p-1", "/review/updates?project=ATLAS&proposalId=p-1", ""],
  ["/review/activation/skills", "/review/activation?group=skills", ""],
  ["/review/proposal/p1", "/library/proposals?idea=p1", ""],
  ["/review/inbound/github/acme/app/12", "/inbound?tab=github", ""],
  ["/review/feedback/f-1", "/review", ""],
  ["/system", "", ""],
  ["/system?tab=jobs&job=x", "", ""],
  ["/system?tab=versions", "", ""],
  ["/system?tab=versions&pack=notes", "", ""],
  ["/library/lessons", "", ""],
  ["/library/lessons?tab=pending", "/review/lessons?tab=pending", "/review?tab=pending&kind=lesson"],
  ["/library/lessons?tab=queue", "/review?tab=queue&kind=candidate", "/review?tab=queue&kind=candidate"],
  ["/library/lessons?tab=queue&candidate=c1", "/review?tab=queue&candidate=c1&kind=candidate&item=candidate%3Ac1", "/review?tab=queue&candidate=c1&kind=candidate&item=candidate%3Ac1"],
  ["/library/lessons?candidate=c1", "/review?candidate=c1&kind=candidate&item=candidate%3Ac1", "/review?candidate=c1&kind=candidate&item=candidate%3Ac1"],
  // As the intake names them.
  ["/library/lessons?candidate=log%3Amissions%2Fa%2Fsummary.md%23draft-1f", "/review?candidate=log%3Amissions%2Fa%2Fsummary.md%23draft-1f&kind=candidate&item=candidate%3Alog%3Amissions%2Fa%2Fsummary.md%23draft-1f", "/review?candidate=log%3Amissions%2Fa%2Fsummary.md%23draft-1f&kind=candidate&item=candidate%3Alog%3Amissions%2Fa%2Fsummary.md%23draft-1f"],
  ["/review/lessons", "", "/review?kind=lesson"],
  ["/review/lessons?lesson=quote-paths", "", "/review?lesson=quote-paths&kind=lesson&item=lesson%3Aquote-paths"],
  ["/review/updates", "", "/review?kind=update"],
  ["/review/updates?project=ATLAS&proposalId=p-1", "", "/review?project=ATLAS&proposalId=p-1&kind=update&item=update%3AATLAS%2Fp-1"],
  ["/library/project-context/updates", "/review/updates", "/review?kind=update"],
  ["/review/activation", "", "/review?kind=activation"],
  ["/review/activation?group=skills", "", "/review?group=skills&kind=activation&item=activation%3Askills"],
  ["/review/activation?approved=skills", "", "/review?approved=skills&tab=history&item=activation%3Askills"],
  ["/library/proposals", "", "/review?kind=proposal"],
  ["/library/proposals?idea=p1", "", "/review?idea=p1&kind=proposal&item=proposal%3Ap1"],
  ["/library/next", "/tasks", "/tasks"],
  ["/library/knowledge", "/library/health", "/library/health"],
  ["/library/project-context", "/projects", "/projects"],
  ["/library/project-context?project=ATLAS", "/projects/ATLAS?project=ATLAS&tab=context", "/projects/ATLAS?project=ATLAS&tab=context"],
  ["/library/project-context?project=ATLAS&sourceId=s1", "/projects/ATLAS?project=ATLAS&sourceId=s1&tab=context&item=s1", "/projects/ATLAS?project=ATLAS&sourceId=s1&tab=context&item=s1"],
  ["/library/project-context?project=atlas", "/projects?project=atlas", "/projects?project=atlas"],
  ["/library/project-context?project=An%20old%20label", "/projects?project=An+old+label", "/projects?project=An+old+label"],
  ["/sessions", "", ""],
  ["/sessions/codex", "/sessions?where=codex", "/sessions?where=codex"],
  ["/sessions/codex?id=s-1", "/sessions?id=s-1&where=codex&session=codex%3As-1", "/sessions?id=s-1&where=codex&session=codex%3As-1"],
  ["/sessions/claude", "/sessions?where=claude-code", "/sessions?where=claude-code"],
  ["/sessions/claude?id=s-1", "/sessions?id=s-1&session=claude-code%3As-1", "/sessions?id=s-1&session=claude-code%3As-1"],
  ["/status", "/system?tab=versions", "/system?tab=versions"],
  ["/packs", "/system?tab=versions", "/system?tab=versions"],
  ["/packs?pack=notes", "/system?pack=notes&tab=versions", "/system?pack=notes&tab=versions"],
  ["/packs/notes", "/system?tab=versions&pack=notes", "/system?tab=versions&pack=notes"],
  ["/packs/notes/overview", "", ""],
  ["/pulse?job=notes-digest", "", "/system?job=notes-digest&tab=jobs"],
];

void (async () => {
  const { ROWS, activeRedirects } = (await import("../lib/redirects.mjs")) as unknown as { ROWS: { with?: string; without?: string }[]; activeRedirects: (exists?: (f: string) => boolean) => Rule[] };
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
  // After the redesign: each new page is there, each page a row replaces is gone.
  const added = ["tasks/[id]/page.tsx", "missions/[slug]/page.tsx", "library/item/[...id]/page.tsx", "review/[kind]/[...id]/page.tsx"];
  const gone = ROWS.flatMap((r) => (r.without && !added.includes(r.without) ? [r.without] : []));
  const later = [...routes.filter((f) => !gone.includes(f)), ...added];

  const follow = (rules: Rule[], files: string[], column: 1 | 2) => {
    const wrong: string[] = [];
    for (const row of ADDRESSES) {
      const to = step(rules, row[0]);
      if ((to ?? "") !== row[column]) wrong.push(`${row[0]}: ${to ?? "stays"}, expected ${row[column] || "stays"}`);
      const end = to ?? row[0];
      if (!served(files, new URL(end, "http://dodd.invalid").pathname)) wrong.push(`${row[0]}: no page at ${end}`);
      if (to && step(rules, to)) wrong.push(`${row[0]}: ${to} redirects again`);
    }
    assert.deepEqual(wrong, []);
  };
  check("today: a new address opens today's page for the record, and today's pages stay", () => follow(now, routes, 1));
  check("after the redesign: an old address opens what replaced it", () => follow(activeRedirects((f) => later.includes(f)), later, 2));
  check("the page files the rows name are today's, the new record pages, or replaced already", () => {
    const replaced = ["library/next/page.tsx", "library/knowledge/page.tsx", "sessions/[agent]/page.tsx"];
    for (const f of replaced) assert.ok(!routes.includes(f), `${f} is back`);
    for (const f of new Set(ROWS.flatMap((r) => [r.with, r.without]).filter((x): x is string => !!x))) assert.ok(routes.includes(f) || added.includes(f) || replaced.includes(f), f);
  });
  check("every redirect is temporary, and a browser's habitual favicon request reaches the icon", () => {
    for (const r of now) assert.equal(r.permanent, false, r.source);
    assert.equal(step(now, "/favicon.ico"), "/icon.svg");
  });

  console.log(`\nredirects selftest: ${failed ? `${failed} FAILED` : "ok"}`);
  if (failed) process.exit(1);
})();
