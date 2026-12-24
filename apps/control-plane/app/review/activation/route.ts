// GET /review/activation, the address 0.65.0 had for the skills, checks and apps that wait for approval, and the one that
// `activation.mjs approve` and `request-restore` print. It leads to the same item in Review. A group can wait twice, its files changed
// and a restore of it requested, and an address that names the group alone means whichever of them waits, or its latest decision in
// History: no row of lib/redirects.mjs can tell, since the table doesn't read the workspace. Reads only: nothing is decided here.
// Pinned by scripts/review-old-addresses.selftest.ts.

import { pendingGroups } from "@dodd/activation";
import { pickRow } from "@/lib/activation-view";
import { WORKSPACE_ROOT } from "@/lib/config";
import { groupKey } from "@/lib/data/review-history";

export const dynamic = "force-dynamic";

const go = (query: URLSearchParams) => new Response(null, { status: 307, headers: { Location: `/review?${query}` } });

export function GET(req: Request) {
  const query = new URL(req.url).searchParams;
  const group = query.get("group")?.trim(), state = query.get("state")?.trim() || undefined;
  const approved = query.get("approved")?.trim(), revision = Number(query.get("revision")) || undefined;
  // The page's own words for what it had open and had just done.
  for (const name of ["group", "state", "approved", "revision", "already", "kind", "tab", "item"]) query.delete(name);
  const history = (item: string | null) => {
    query.set("tab", "history");
    if (item) query.set("item", item);
    return go(query);
  };
  if (approved) {
    if (approved === "set") return history(null); // the whole current set at once
    let made: string | null = null;
    try {
      made = groupKey(approved, revision);
    } catch { /* the approvals can't be read: History says it */ }
    return history(made ?? `activation:${approved}`);
  }
  let restore = false;
  const [key, inKey] = (group ?? "").split("|");
  if (group) {
    restore = (state ?? inKey) === "restore";
    try {
      const row = pickRow(pendingGroups(WORKSPACE_ROOT).groups, group, state), decided = row ? null : groupKey(key!);
      // Nothing of it waits: the old page showed what is approved, and that is its latest decision.
      if (decided) return history(decided);
      if (row) restore = row.state === "restore";
    } catch {
      // Not readable now: the address still says which one is meant, and Review says what can't be read.
    }
  }
  query.set("kind", "activation");
  if (group) query.set("item", `activation:${key}${restore ? "|restore" : ""}`);
  return go(query);
}
