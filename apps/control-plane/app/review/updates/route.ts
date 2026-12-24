// GET /review/updates, the address 0.65.0 had for a knowledge update, and the one that the MCP tools say. It leads to the same update in
// Review. ?project= is taken as that page took it: a key in any case, a name or a former key. Reads only: nothing is decided here.
// Pinned by scripts/review-old-addresses.selftest.ts.

import { WORKSPACE_ROOT } from "@/lib/config";
import { projectKeyOf } from "@/lib/project-word";
import { readStoredUpdate } from "@/lib/review-reader";

export const dynamic = "force-dynamic";

export function GET(req: Request) {
  const query = new URL(req.url).searchParams, asked = query.get("project")?.trim(), id = query.get("proposalId")?.trim();
  // The page's own words for what it had open, and Review's.
  for (const name of ["proposalId", "mode", "kind", "tab", "item"]) query.delete(name);
  query.set("kind", "update");
  if (asked) {
    let key: string | null = null;
    try {
      // The update's own record has the key it is listed under, also where that project was renamed since.
      if (id) key = readStoredUpdate(WORKSPACE_ROOT, asked, id).project;
    } catch { /* no such update of this project, or it can't be read: Review says which */ }
    key ??= projectKeyOf(asked);
    query.set("project", key);
    if (id) query.set("item", `update:${key}/${id}`);
  }
  return new Response(null, { status: 307, headers: { Location: `/review?${query}` } });
}
