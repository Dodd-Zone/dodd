// GET /library/project-context, the address 0.65.0 had for what is a project's Context tab now. ?project= is taken as that page
// took it: a key in any case, a name or a former key. No row of lib/redirects.mjs can do that: the table doesn't read the workspace.
// Pinned by scripts/old-urls.selftest.ts.

import { renamedQuery } from "@/lib/old-addresses";
import { projectKeyOf } from "@/lib/project-word";

export const dynamic = "force-dynamic";

const go = (to: string) => new Response(null, { status: 307, headers: { Location: to } });

export function GET(req: Request) {
  const query = new URL(req.url).searchParams;
  const asked = query.get("project")?.trim();
  if (!asked || /^\.{1,2}$/.test(asked)) return go("/projects"); // dots alone are no name: in a path they mean another folder
  query.set("tab", "context");
  // A word that no project goes by stays as it is: the project's page names it as not found.
  return go(`/projects/${encodeURIComponent(projectKeyOf(asked))}?${renamedQuery("/projects/[key]", query) ?? query}`);
}
