// GET /api/reports/render?id=... — render a single report to HTML.
// Mirrors src/routes/reports.js router.get('/api/reports/render').

import fs from "node:fs";
import { NextResponse } from "next/server";
import { parseFrontmatter } from "@/lib/frontmatter.mjs";
import { renderMarkdown } from "@/lib/markdown";

import { isMarkdownPath, realPathInside, safeResolve } from "@/lib/fs-utils";
import { OPS_RUNS_DIR } from "@/lib/config";

export async function GET(req: Request): Promise<NextResponse> {
  const id = new URL(req.url).searchParams.get("id");
  if (!id) return NextResponse.json({ error: "missing id" }, { status: 400 });
  const filePath = safeResolve(id);
  if (!filePath) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  // Only Markdown is rendered; anything else is refused before the file is touched.
  if (!isMarkdownPath(filePath)) return NextResponse.json({ error: "only .md files can be rendered" }, { status: 400 });
  if (!fs.existsSync(filePath)) return NextResponse.json({ error: "not found" }, { status: 404 });
  // A link or junction inside the tree must not lead out of it.
  if (!realPathInside(filePath, [OPS_RUNS_DIR])) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const raw = fs.readFileSync(filePath, "utf8");
  const { data, content } = parseFrontmatter(raw);
  return NextResponse.json({ id, frontmatter: data, html: renderMarkdown(content), relPath: id });
}
