// The one table of addresses that moved or are about to: next.config.mjs answers every row in Next's router,
// before a page renders (one 307 with a relative Location, the rest of the query kept).
//
// The redesign replaces the pages one by one, so a row can depend on a page file under app/:
//   without: the row holds while that page does not exist. A new address (/tasks/T-1) opens today's page for the
//            same record until its own page is built; an old one (/status) opens what replaced it once it is deleted.
//   with:    the row holds while that page exists.
// Building the new page or deleting the old one is all a slice does; nobody edits a row or switches it on.
// The rows run in order and the first match wins, so a record comes before its list.
// An old query on an address that stays (/tasks?scope=overdue) is the page's own: lib/old-addresses.ts.
// Pinned by scripts/redirects.selftest.ts, which follows every row in both worlds. Plain ESM: Next reads it as is.

import fs from "node:fs";
import { fileURLToPath } from "node:url";

const has = (key, value) => ({ type: "query", key, ...(value ? { value } : {}) });

// The page files the rows ask for.
const TASK = "tasks/[id]/page.tsx";
const MISSION = "missions/[slug]/page.tsx";
const LIBRARY_ITEM = "library/item/[...id]/page.tsx";
const REVIEW_ITEM = "review/[kind]/[...id]/page.tsx";
const LESSONS = "review/lessons/page.tsx";
const UPDATES = "review/updates/page.tsx";
const ACTIVATION = "review/activation/page.tsx";
const PROPOSALS = "library/proposals/page.tsx";
const CONTEXT = "library/project-context/page.tsx";
const STATUS = "status/page.tsx";
const PACKS = "packs/page.tsx";
const AGENT = "sessions/[agent]/page.tsx";

/** Every moved address: `from`, the query it needs (`has`), `to`, and the page file it depends on. */
export const ROWS = [
  // A browser asks for /favicon.ico by habit; the icon is app/icon.svg.
  { from: "/favicon.ico", to: "/icon.svg" },

  // New addresses, until their page exists.
  { from: "/tasks/:id((?!settings$)[^/]+)", to: "/tasks?task=:id", without: TASK },
  { from: "/missions/:slug", to: "/missions?mission=:slug", without: MISSION },
  { from: "/library/item/:id(.+)", to: "/library?item=:id", without: LIBRARY_ITEM },
  { from: "/review/question/:id", to: "/?question=:id", without: REVIEW_ITEM }, // "/" leads a question on to its page (lib/old-addresses.ts)
  { from: "/review/lesson/:id", to: "/review/lessons?lesson=:id", without: REVIEW_ITEM },
  { from: "/review/candidate/:id", to: "/library/lessons?tab=queue&candidate=:id", without: REVIEW_ITEM },
  { from: "/review/update/:project/:id", to: "/review/updates?project=:project&proposalId=:id", without: REVIEW_ITEM },
  { from: "/review/activation/:group(.+)", to: "/review/activation?group=:group", without: REVIEW_ITEM },
  { from: "/review/proposal/:id", to: "/library/proposals?idea=:id", without: REVIEW_ITEM },
  { from: "/review/inbound/:source/:key(.+)", to: "/inbound?tab=:source", without: REVIEW_ITEM },
  { from: "/review/:kind/:id(.+)", to: "/review", without: REVIEW_ITEM },
  { from: "/system", has: [has("tab", "versions"), has("pack", "core")], to: "/status", with: STATUS },
  { from: "/system", has: [has("tab", "versions"), has("pack")], to: "/packs", with: PACKS },
  { from: "/system", has: [has("tab", "versions")], to: "/status", with: STATUS },

  // Lesson approval and the knowledge-update review moved from the Library to Review in v0.53 (Q84). A #lesson-id stays with the browser.
  { from: "/library/lessons", has: [has("tab", "pending")], to: "/review/lessons", with: LESSONS },
  { from: "/library/project-context/updates", to: "/review/updates", with: UPDATES },

  // Old addresses, once their page is gone.
  { from: "/library/lessons", has: [has("tab", "pending")], to: "/review?kind=lesson", without: LESSONS },
  { from: "/library/lessons", has: [has("tab", "queue"), has("candidate", "(?<id>.+)")], to: "/review?kind=candidate&item=candidate::id", without: LESSONS },
  { from: "/library/lessons", has: [has("tab", "queue")], to: "/review?kind=candidate", without: LESSONS },
  { from: "/review/lessons", has: [has("lesson", "(?<id>.+)")], to: "/review?kind=lesson&item=lesson::id", without: LESSONS },
  { from: "/review/lessons", to: "/review?kind=lesson", without: LESSONS },
  { from: "/library/project-context/updates", to: "/review?kind=update", without: UPDATES },
  { from: "/review/updates", has: [has("project", "(?<project>.+)"), has("proposalId", "(?<id>.+)")], to: "/review?kind=update&item=update::project/:id", without: UPDATES },
  { from: "/review/updates", to: "/review?kind=update", without: UPDATES },
  { from: "/review/activation", has: [has("approved", "(?<group>.+)")], to: "/review?tab=history&item=activation::group", without: ACTIVATION },
  { from: "/review/activation", has: [has("group", "(?<group>.+)")], to: "/review?kind=activation&item=activation::group", without: ACTIVATION },
  { from: "/review/activation", to: "/review?kind=activation", without: ACTIVATION },
  { from: "/library/proposals", has: [has("idea", "(?<id>.+)")], to: "/review?kind=proposal&item=proposal::id", without: PROPOSALS },
  { from: "/library/proposals", to: "/review?kind=proposal", without: PROPOSALS },
  { from: "/library/project-context", has: [has("project", "(?<project>.+)"), has("sourceId", "(?<id>.+)")], to: "/projects/:project?tab=context&item=:id", without: CONTEXT },
  { from: "/library/project-context", has: [has("project", "(?<project>.+)")], to: "/projects/:project?tab=context", without: CONTEXT },
  { from: "/library/project-context", to: "/projects", without: CONTEXT },
  { from: "/library/next", to: "/tasks", without: "library/next/page.tsx" }, // next steps are tasks now (D18)
  { from: "/library/knowledge", to: "/library/health", without: "library/knowledge/page.tsx" },
  { from: "/sessions/:agent", has: [has("id", "(?<id>.+)")], to: "/sessions?where=:agent&session=:agent::id", without: AGENT },
  { from: "/sessions/:agent", to: "/sessions?where=:agent", without: AGENT },
  { from: "/status", to: "/system?tab=versions", without: STATUS },
  { from: "/packs", to: "/system?tab=versions", without: PACKS },
  { from: "/packs/:pack", to: "/system?tab=versions&pack=:pack", without: "packs/[pack]/page.tsx" },
  { from: "/pulse", to: "/system?tab=jobs", without: "pulse/page.tsx" },
];

const APP = new URL("../app/", import.meta.url);
const pageExists = (file) => fs.existsSync(fileURLToPath(new URL(file.split("/").map(encodeURIComponent).join("/"), APP)));

/** The rows that hold for the pages that exist, as Next's redirects(). */
export function activeRedirects(exists = pageExists) {
  return ROWS.filter((r) => (!r.with || exists(r.with)) && (!r.without || !exists(r.without))).map((r) => ({
    source: r.from,
    destination: r.to,
    permanent: false,
    ...(r.has ? { has: r.has } : {}),
  }));
}
