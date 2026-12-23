// The loader of the Sessions page: the sessions that its address asks for, newest first, from the one list over Claude Code, Codex, T3 Code
// and the jobs (lib/data/session-list.ts). Pinned by scripts/sessions-page.selftest.ts and e2e/specs/42-sessions-list.spec.mjs.

import { loadTaskSettings } from "@dodd/tasks";
import { CONTENT_ROOT } from "@/lib/config";
import { loadSessionList } from "@/lib/data/session-list";
import { NONE } from "@/lib/filter-params";
import type { SessionList, SessionListQuery, SessionRow } from "@/lib/session-list";
import { ALL, notThere } from "./list-spec";
import { pageLoader, type PageError } from "./page-view";
import { readSessionsAddress, sessionFields, WHERE } from "./session-fields";

export interface SessionsPage extends Pick<SessionList, "total" | "all" | "search"> {
  rows: SessionRow[];
  /** The keys the Project filter offers. */
  projects: string[];
  /** The values of the address these rows were read for, as JSON. */
  read: string;
  /** There are older rows than these. */
  more: boolean;
}

/** `address`: the query of the page. */
export const loadSessionsPage = pageLoader("Sessions", { rows: [], projects: [], read: "", more: false, total: 0, all: 0, search: null } as SessionsPage, async (address: string) => {
  // As in the Feed: with settings that can't be read, a project that was chosen stays one, so that it doesn't turn into all of them.
  const settings = loadTaskSettings(CONTENT_ROOT);
  const asked = settings.error || settings.identityError ? (new URLSearchParams(address).get("project")?.split(",").filter((key) => key && key !== NONE) ?? []) : [];
  const projects = [...new Set([...settings.projects.map((p) => p.key), ...asked])].sort();
  const values = readSessionsAddress(projects, address);

  const { status, by } = sessionFields();
  // Nothing answers to a value that is none, and the list would take it for no filter.
  const nothing = Boolean(notThere(status, values.status) ?? notThere(by, values.by));
  const query = (nothing ? { by: "all", limit: 1 } : {
    q: values.q || undefined, where: values.where, project: values.project, status: values.status === ALL ? undefined : values.status, by: values.by, limit: Number(values.limit),
  }) as SessionListQuery;
  // What fails may name a folder of the user's home, which is nothing for a page or a log.
  const { rows, next, total, all, sources, search } = await loadSessionList(query).catch(() => { throw new Error("Something they need can't be read"); });

  const partial: PageError[] = sources.map(({ where, reason }) => ({ name: where === "logs" ? "Session logs" : where === "tasks" ? "Tasks" : where === "job" ? "Jobs" : WHERE[where], reason }));
  if (asked.length || settings.error || settings.identityError) partial.push({ name: "Projects", reason: "Not all of them can be read, so the Project filter may miss some." });
  return {
    rows: nothing ? [] : rows,
    total: nothing ? 0 : total,
    all,
    search,
    more: !nothing && next !== null,
    projects,
    read: JSON.stringify(values),
    partial,
  };
});
