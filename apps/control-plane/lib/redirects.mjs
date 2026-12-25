// The one table of addresses that moved: next.config.mjs answers every row in Next's router,
// before a page renders (one 307 with a relative Location, the rest of the query kept).
//
// The rows run in order and the first match wins, so a record comes before its list.
// An old query on an address that stays (/tasks?scope=overdue) is the page's own: lib/old-addresses.ts.
// An address whose new one depends on what the workspace holds is a route under app/: app/library/project-context/route.ts,
// app/review/activation/route.ts and app/review/updates/route.ts.
// Pinned by scripts/redirects.selftest.ts, which follows every row. Plain ESM: Next reads it as is.

const has = (key, value) => ({ type: "query", key, ...(value ? { value } : {}) });

/** Every moved address: `from`, the query it needs (`has`) and `to`. */
export const ROWS = [
  // A browser asks for /favicon.ico by habit; the icon is app/icon.svg.
  { from: "/favicon.ico", to: "/icon.svg" },

  // The name of a place in the menu, typed as an address. /work depends on the workspace: app/work/route.ts.
  { from: "/overview", to: "/" },
  { from: "/today", to: "/" },
  { from: "/knowledge", to: "/library" },

  // Old addresses: their page is gone.
  { from: "/library/lessons", has: [has("tab", "pending")], to: "/review?kind=lesson" },
  // The candidates are decided in Review. The queue was the first tab once, so an old link to a candidate may name none.
  { from: "/library/lessons", has: [has("candidate", "(?<id>.+)")], to: "/review?kind=candidate&item=candidate::id" },
  { from: "/library/lessons", has: [has("tab", "queue")], to: "/review?kind=candidate" },
  { from: "/review/lessons", has: [has("lesson", "(?<id>.+)")], to: "/review?kind=lesson&item=lesson::id" }, // what `lessons.mjs approve <id>` opens
  { from: "/review/lessons", to: "/review?kind=lesson" },
  { from: "/library/project-context/updates", to: "/review/updates" }, // whose route knows the project
  { from: "/library/next", to: "/tasks" }, // next steps are tasks now (D18)
  { from: "/library/knowledge", to: "/library/health#health-knowledge" },
  // The list calls it by its whole name.
  { from: "/sessions/claude", has: [has("id", "(?<id>.+)")], to: "/sessions?session=claude-code::id" },
  { from: "/sessions/claude", to: "/sessions?where=claude-code" },
  { from: "/sessions/:agent", has: [has("id", "(?<id>.+)")], to: "/sessions?where=:agent&session=:agent::id" },
  { from: "/sessions/:agent", to: "/sessions?where=:agent" },
  { from: "/status", to: "/system?tab=versions" },
  { from: "/packs", to: "/system?tab=versions" }, // with its ?pack=
  { from: "/packs/:pack", to: "/system?tab=versions&pack=:pack" },
];

/** The rows as Next's redirects(). */
export const activeRedirects = () => ROWS.map((r) => ({ source: r.from, destination: r.to, permanent: false, ...(r.has ? { has: r.has } : {}) }));
