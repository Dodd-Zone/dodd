// POST /api/links/repair — { sourceId, target, to } point every [[target]] in
// the document `sourceId` at the item `to` (Content health's "Repair" on a
// broken link, usually one left behind by a rename outside the dashboard).
// Markdown files under content/ only. Returns { repaired: <links changed> }.

import { NextResponse } from "next/server";
import { repairLink, RelatedLinkError } from "@/lib/related-links";
import { invalidateLinkCache } from "@/lib/links";
import { makeLogger } from "@/lib/logger";

const log = makeLogger("links");

export async function POST(req: Request) {
  let body: { sourceId?: unknown; target?: unknown; to?: unknown };
  try {
    body = ((await req.json()) ?? {}) as typeof body;
  } catch {
    return NextResponse.json({ error: "body must be JSON" }, { status: 400 });
  }
  if (typeof body.sourceId !== "string" || typeof body.target !== "string" || typeof body.to !== "string") {
    return NextResponse.json({ error: "sourceId, target and to are required" }, { status: 400 });
  }
  try {
    const repaired = repairLink(body.sourceId, body.target, body.to);
    invalidateLinkCache();
    log.info("repaired", { sourceId: body.sourceId, target: body.target, to: body.to, repaired });
    return NextResponse.json({ repaired });
  } catch (e) {
    if (e instanceof RelatedLinkError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
