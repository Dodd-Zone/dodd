// GET /review/activation, the address 0.65.0 had for the skills, checks and apps that wait for approval, and the one that
// `activation.mjs approve` and `request-restore` print. It leads to the same item in Review. A group can wait twice, its files changed
// and a restore of it requested, and an address that names the group alone means whichever of them waits: no row of lib/redirects.mjs
// can tell, since the table doesn't read the workspace. Reads only: nothing is decided here.
// Pinned by scripts/review-old-addresses.selftest.ts.

import { pendingGroups, type PendingGroup } from "@dodd/activation";
import { pickRow } from "@/lib/activation-view";
import { WORKSPACE_ROOT } from "@/lib/config";

export const dynamic = "force-dynamic";

const go = (query: URLSearchParams) => new Response(null, { status: 307, headers: { Location: `/review?${query}` } });

export function GET(req: Request) {
  const query = new URL(req.url).searchParams;
  const group = query.get("group")?.trim(), state = query.get("state")?.trim() || undefined, approved = query.get("approved")?.trim();
  // The page's own words for what it had open and had just done.
  for (const name of ["group", "state", "approved", "revision", "already", "kind", "tab", "item"]) query.delete(name);
  if (approved) {
    query.set("tab", "history");
    // "set": the whole current set at once, which has no single record.
    if (approved !== "set") query.set("item", `activation:${approved}`);
    return go(query);
  }
  query.set("kind", "activation");
  if (group) {
    const [key, inKey] = group.split("|");
    let waiting: PendingGroup[] = [];
    try {
      waiting = pendingGroups(WORKSPACE_ROOT).groups;
    } catch {
      // Not readable now: the address still says which one is meant, and Review says what can't be read.
    }
    const restore = (pickRow(waiting, group, state)?.state ?? state ?? inKey) === "restore";
    query.set("item", `activation:${key}${restore ? "|restore" : ""}`);
  }
  return go(query);
}
