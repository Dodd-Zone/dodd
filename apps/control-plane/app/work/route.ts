// GET /work: the name of a place in the menu, typed as an address. It opens what the menu opens, the first page of Work that this workspace
// shows (display.pages). No row of lib/redirects.mjs can do that: the table doesn't read the workspace. Pinned by scripts/old-urls.selftest.ts.

import { resolveNav } from "@/lib/nav";
import { getWorkspaceSettings } from "@/lib/workspace-settings";

export const dynamic = "force-dynamic";

export function GET(req: Request) {
  const work = resolveNav(getWorkspaceSettings().navPages).destinations.find((d) => d.id === "work");
  return new Response(null, { status: 307, headers: { Location: `${work?.href ?? "/tasks"}${new URL(req.url).search}` } });
}
