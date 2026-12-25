// Old queries on addresses that stay: /tasks?scope=overdue, /system?tab=activity. The page calls these itself,
// because only it knows which query it reads today; an address that moves as a whole is a row in lib/redirects.mjs.
// Pure. Tasks uses tasksRedirect, the start page startRedirect, today's Health and System pages healthTabRedirect and systemTabRedirect.
// renamedQuery holds the redesign's names (page-specs, "Address"): a page calls it from the slice that rebuilds it.
// Pinned by scripts/old-urls.selftest.ts and scripts/detail-param.selftest.ts.

import type { TaskCategory } from "@dodd/tasks/derive";
import type { WorkScope } from "@dodd/tasks/selectors";
import type { TaskStatusDef } from "@/lib/tasks-client";

/**
 * What each old `scope=` says in the new address. Section 2.1 names open, overdue and ready; the rest are the other work scopes that links
 * use today. The list shows as many tasks as the count beside the link says, so a scope that leaves out what waits names the statuses: by
 * category, as the count does, because a workspace has statuses of its own. `only` holds the two rules that no filter of section 2.1 can say.
 * Pinned against the scopes themselves by scripts/today.selftest.ts.
 */
export const SCOPE_REDIRECTS: Record<WorkScope, Partial<Record<"due" | "owner" | "only", string>> & { status?: TaskCategory[] }> = {
  open: {},
  overdue: { due: "overdue" },
  ready: { owner: "agent", status: ["open"], only: "ready" },
  "overdue-ready": { due: "overdue", owner: "agent", status: ["open"], only: "ready" },
  "overdue-workable": { due: "overdue", status: ["open", "active"] },
  "due-today": { due: "today" },
  "due-week": { due: "week", status: ["open", "active"] },
  "in-progress": { status: ["active"] },
  waiting: { status: ["waiting"] },
  blocked: { status: ["blocked"] },
  planned: { only: "planned" },
};

/** The new address for an old Tasks query, or null when it needs no change. Other parameters are kept. `statuses`: those of the workspace. */
export function tasksRedirect(query: string | URLSearchParams, statuses: readonly TaskStatusDef[]): string | null {
  const q = new URLSearchParams(query);
  const before = q.toString();
  const view = q.get("view");
  const scope = q.get("scope") ?? "";
  const show = q.get("show");
  const unfiled = q.get("unfiled");
  for (const name of ["scope", "show", "unfiled"]) q.delete(name);

  // show=: the list's finished or everything. A scope decides it instead, as on today's page.
  if (show === "done" || show === "all") q.set("status", show === "done" ? "closed" : show);
  if (Object.hasOwn(SCOPE_REDIRECTS, scope)) {
    q.delete("status");
    for (const [name, wanted] of Object.entries(SCOPE_REDIRECTS[scope as WorkScope])) {
      const value = typeof wanted === "string" ? wanted : statuses.filter((s) => wanted.includes(s.category)).map((s) => s.id).join(",");
      if (value) q.set(name, value); // without a status of that category the count is 0, and nothing links there
    }
  }
  // view=: Today and Week become due filters on the list, which is the default.
  if (view === "today" || view === "week" || view === "list") q.delete("view");
  if ((view === "today" || view === "week") && !q.has("due")) q.set("due", view);
  if (unfiled === "1") q.set("project", "none");
  if (q.get("owner") === "ai") q.set("owner", "agent");

  const after = q.toString();
  if (after === before) return null;
  // As lib/filter-params.ts writes it: status=todo,doing.
  return after ? `/tasks?${after.replace(/%2C/g, ",")}` : "/tasks";
}

type Params = Record<string, string | string[] | undefined>;

/** Where a record that the former start page opened has its page now: /?task=, /?question=. Null: no such address. */
export function startRedirect({ task, question }: Params): string | null {
  const [t, q] = [task, question].map((given) => (Array.isArray(given) ? given[0] : given));
  if (t) return `/tasks?task=${encodeURIComponent(t)}`;
  return q ? `/review?item=question:${encodeURIComponent(q)}` : null;
}

const HEALTH_TABS: Record<string, string> = { next: "/tasks", knowledge: "/library/health#health-knowledge", install: "/system?tab=versions" };

/** Where an old Library Health tab lives now, or null when `tab` is not one of them (the page stays on Health). */
export function healthTabRedirect(tab: string | string[] | undefined): string | null {
  const first = Array.isArray(tab) ? tab[0] : tab;
  return first && Object.hasOwn(HEALTH_TABS, first) ? HEALTH_TABS[first] : null;
}

/** /system?tab=activity (v0.50 to v0.52) is Activity > Feed (Q90), with the feed's own ?days= and ?area=; null stays on Jobs. */
export function systemTabRedirect(sp: Params): string | null {
  if (sp.tab !== "activity") return null;
  const q = new URLSearchParams();
  for (const k of ["days", "area"]) {
    const v = sp[k];
    if (typeof v === "string") q.set(k, v);
  }
  return q.size ? `/activity?${q}` : "/activity";
}

/**
 * What an old parameter becomes: another name, with its values mapped (null: a value that is dropped). `null` drops the parameter.
 * `add`: its words join those that the new name already has, as in a search, where every word has to stand.
 */
type Rename = { to: string; values?: Record<string, string | null>; prefix?: string; add?: true } | null;

const RENAMES = {
  "/sessions": { id: { to: "session", prefix: "claude-code:" }, view: null },
  "/activity": { days: { to: "since", values: { "1": "24h", "7": "7d", "30": "30d", "90": "90d" } }, area: { to: "type", values: { decision: "review" } } },
  "/inbound": { tab: { to: "source" } },
  "/library/lessons": { tab: { to: "status", values: { lessons: null, recurring: "recurring" } }, suggested: null },
  "/system": {
    tab: { to: "tab", values: { jobs: null } },
    status: { to: "status", values: { failed: "failing" } },
    // "elsewhere" has no successor: it goes on as it is, and the list says that Status has no such value.
    jstate: { to: "status", values: { attention: "failing" } },
    jrunner: { to: "runner", values: { claude: "agent", node: "script" } },
    jq: { to: "q" },
    // The list has no filter for a job's category, but its search reads it.
    jcat: { to: "q", add: true },
    jgroup: null,
  },
  // project= and sourceId= come from /library/project-context (app/library/project-context/route.ts).
  "/projects/[key]": { tab: { to: "tab", values: { configuration: "settings", access: "settings" } }, project: null, sourceId: { to: "item" } },
} satisfies Record<string, Record<string, Rename>>;

export type RenamedPage = keyof typeof RENAMES;

/** The query a rebuilt page reads for an old one, or null when it needs no change. Parameters without a new name are kept; a new name already there wins, except for `add`. */
export function renamedQuery(page: RenamedPage, query: string | URLSearchParams): string | null {
  const old = new URLSearchParams(query);
  const rules: Record<string, Rename> = RENAMES[page];
  const q = new URLSearchParams();
  for (const [name, value] of old) if (!Object.hasOwn(rules, name)) q.append(name, value);
  for (const [name, rule] of Object.entries(rules)) {
    const value = old.get(name);
    if (!rule || value === null || (q.has(rule.to) && !rule.add)) continue;
    const mapped = rule.values && Object.hasOwn(rule.values, value) ? rule.values[value] : value;
    if (mapped !== null) q.set(rule.to, [rule.add && q.get(rule.to), `${rule.prefix ?? ""}${mapped}`].filter(Boolean).join(" "));
  }
  const same = (a: URLSearchParams) => [...a].map((e) => e.join("=")).sort().join("&");
  return same(q) === same(old) ? null : q.toString();
}

/**
 * /system?filter= was a filter of a pack's list under Jobs. That list can have moved to the pack's own page, and then nothing on Jobs reads
 * it: the query without it, or null when it stays. `sources`: the lists under Jobs, null when not known. As in components/pulse/HealthSources.tsx,
 * a filter is for the source that `tab` names, or for every source without one.
 */
export function withoutUnreadFilter(query: string | URLSearchParams, sources: readonly string[] | null): string | null {
  const q = new URLSearchParams(query);
  const tab = q.get("tab");
  if (!q.has("filter") || !sources || (tab ? sources.includes(tab) : sources.length)) return null;
  q.delete("filter");
  return q.toString();
}
