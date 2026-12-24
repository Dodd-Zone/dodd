// GET /api/items/preview?id=<logical-id> — the small card the reader shows when
// a [[wiki-link]] is hovered or focused: title, kind, state, date and the start
// of the body as plain text.
//
// Stricter than the render route on purpose. safeResolveItem accepts any path
// under the code root as well as the content root, so on its own `?id=package.json`
// would be read. A preview is only ever asked for a link target, and link
// targets are indexed items, so anything not in the link index is a 404.

import { NextResponse } from "next/server";

import { safeResolveItem } from "@/lib/fs-utils";
import { getLinkIndex } from "@/lib/links";
import { readDoc } from "@/lib/data/doc-cache";
import { supersedeInfo } from "@/lib/render-extras";
import { displayTitle, plainText } from "@/lib/format/display";
import { listed, taskStates } from "@/lib/pages/library";
import { stateOfDocument } from "@/lib/pages/library-fields";
import type { Item } from "@/lib/scan";

const EXCERPT_CHARS = 400;

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const id = searchParams.get("id");
  if (!id) return NextResponse.json({ error: "missing id" }, { status: 400 });
  const filePath = safeResolveItem(id);
  if (!filePath) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const item = getLinkIndex().itemsById.get(id);
  if (!item) return NextResponse.json({ error: "not found" }, { status: 404 });
  const doc = readDoc(filePath);
  if (!doc) return NextResponse.json({ error: "not found" }, { status: 404 });

  // The H1 is the title the card already shows, and many documents follow it
  // with a `**Status:** active **Created:** ...` block the card also shows as
  // chips. Leaving either in would spend the excerpt repeating the header.
  const paragraphs = doc.content.replace(/^\s*#\s+[^\n]*/, "").split(/\n\s*\n/);
  while (paragraphs.length && (!paragraphs[0].trim() || /^\s*\*\*[^*\n]{1,40}:\*\*/.test(paragraphs[0]))) {
    paragraphs.shift();
  }
  const body = paragraphs.join("\n\n");
  const supersede = supersedeInfo(id);
  const successor = supersede?.supersededBy[0];

  return NextResponse.json({
    id,
    title: displayTitle({ title: item.title, id: item.id, slug: item.slug }),
    kind: item.kind ?? null,
    state: stateOfDocument(listed(item as Item, () => undefined, taskStates())) ?? null,
    date: item.date ?? "",
    excerpt: plainText(body, EXCERPT_CHARS),
    supersededBy: successor ? { id: successor.id, title: successor.title } : null,
  });
}
