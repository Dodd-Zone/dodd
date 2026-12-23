// GET /library/project-context, the address 0.65.0 had for what is a project's Context tab now. ?project= is taken as that page
// took it: a key in any case, a name or a former key. No row of lib/redirects.mjs can do that: the table doesn't read the workspace.
// Pinned by scripts/old-urls.selftest.ts.

import { createProjectContextService, ProjectContextError } from "@dodd/project-context";
import { WORKSPACE_ROOT } from "@/lib/config";
import { renamedQuery } from "@/lib/old-addresses";

export const dynamic = "force-dynamic";

const go = (to: string) => new Response(null, { status: 307, headers: { Location: to } });

export function GET(req: Request) {
  const query = new URL(req.url).searchParams;
  const asked = query.get("project")?.trim();
  if (!asked) return go("/projects");
  let key = asked;
  try {
    key = createProjectContextService({ workspaceRoot: WORKSPACE_ROOT }).resolve(asked).key;
  } catch (err) {
    const code = err instanceof ProjectContextError ? err.code : null;
    // A word that no project, or more than one, goes by stays as it is: the project's page names it as not found.
    // Where the lookup itself failed, the word may well be a key.
    if (code !== "project_unknown" && code !== "project_ambiguous" && /^[a-z][a-z0-9]{1,9}$/i.test(asked)) key = asked.toUpperCase();
  }
  query.set("tab", "context");
  return go(`/projects/${encodeURIComponent(key)}?${renamedQuery("/projects/[key]", query) ?? query}`);
}
