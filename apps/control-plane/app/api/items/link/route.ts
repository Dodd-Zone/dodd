// POST /api/items/link — { from, to } add a link to `to` inside the document
// `from`: a "- [[<to id>|<to title>]]" line under a "## Related" heading at
// the end of `from` (the heading is added when missing). This writes into
// another document, so it is limited to markdown files under content/, and a
// link that is already there is not added twice.

import { NextResponse } from "next/server";
import { addRelatedLink, RelatedLinkError } from "@/lib/related-links";
import { invalidateLinkCache } from "@/lib/links";
import { makeLogger } from "@/lib/logger";

const log = makeLogger("links");

export async function POST(req: Request) {
  let body: { from?: unknown; to?: unknown };
  try {
    body = ((await req.json()) ?? {}) as typeof body;
  } catch {
    return NextResponse.json({ error: "body must be JSON" }, { status: 400 });
  }
  if (typeof body.from !== "string" || typeof body.to !== "string") {
    return NextResponse.json({ error: "from and to are item ids" }, { status: 400 });
  }
  try {
    const result = addRelatedLink(body.from, body.to);
    invalidateLinkCache();
    log.info("linked", { from: body.from, to: body.to, added: result.added });
    return NextResponse.json(result);
  } catch (e) {
    if (e instanceof RelatedLinkError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
