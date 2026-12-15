// GET /api/items/render?id=<logical-id> — render one item to HTML.
// Mirrors src/routes/items.js (router.get('/api/items/render', ...)) byte-for-byte.
//
// The HTML comes from renderMarkdown (lib/markdown.ts), which registers the
// safe-HTML and [[wiki-link]] marked extensions before parsing.

import fs from "node:fs";
import { parseFrontmatter } from "@/lib/frontmatter.mjs";
import { renderMarkdown } from "@/lib/markdown";
import { NextResponse } from "next/server";

import { isMarkdownPath, itemRealRoots, realPathInside, safeResolveItem } from "@/lib/fs-utils";
import { buildRenderExtras } from "@/lib/render-extras";

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const id = searchParams.get("id");
  if (!id) return NextResponse.json({ error: "missing id" }, { status: 400 });
  const filePath = safeResolveItem(id);
  if (!filePath) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  // Only Markdown is rendered; anything else is refused before the file is touched.
  if (!isMarkdownPath(filePath)) return NextResponse.json({ error: "only .md files can be rendered" }, { status: 400 });
  if (!fs.existsSync(filePath)) return NextResponse.json({ error: "not found" }, { status: 404 });
  // A link or junction inside the tree must not lead out of it.
  if (!realPathInside(filePath, itemRealRoots())) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const raw = fs.readFileSync(filePath, "utf8");
  const { data, content } = parseFrontmatter(raw);
  const extras = buildRenderExtras(id);
  return NextResponse.json({
    id,
    frontmatter: data,
    html: renderMarkdown(content),
    relPath: id,
    extras,
    // Brain dump notes hold raw pastes (Slack, web pages). The reader renders
    // them from the markdown as elements, not from this HTML.
    ...(id.startsWith("inbox/") ? { markdown: content } : {}),
  });
}
