// POST /api/items/move-inbox — process an inbox item into a typed home.
// Mirrors src/routes/items.js (router.post('/api/items/move-inbox', ...)) byte-for-byte.

import fs from "node:fs";
import path from "node:path";
import { parseFrontmatter } from "@/lib/frontmatter.mjs";
import { NextResponse } from "next/server";

import { safeResolveItem, deriveCard } from "@/lib/fs-utils";
import { isCaptureKind, scaffoldItem, type ScaffoldResult } from "@/lib/capture";
import { invalidateLinkCache } from "@/lib/links";
import { processingCounts } from "@/lib/data/tasks";
import { makeLogger } from "@/lib/logger";

const log = makeLogger("items");

export async function POST(req: Request) {
  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) || {};
  } catch {
    body = {};
  }
  const { id, toKind, toSlug, toIntelDomain } = body as {
    id?: string;
    toKind?: string;
    toSlug?: string;
    toIntelDomain?: string;
  };

  if (!id || !toKind) return NextResponse.json({ error: "missing id / toKind" }, { status: 400 });
  if (toKind === "inbox-item") return NextResponse.json({ error: "use rename for inbox-only moves" }, { status: 400 });
  if (!isCaptureKind(toKind)) return NextResponse.json({ error: `unsupported toKind: ${toKind}` }, { status: 400 });
  if (!/^inbox\/[^/]+\.md$/.test(id)) {
    return NextResponse.json({ error: "id must be an inbox markdown item (inbox/<filename>.md)" }, { status: 400 });
  }
  const srcAbs = safeResolveItem(id);
  if (!srcAbs || !fs.existsSync(srcAbs)) return NextResponse.json({ error: "source not found" }, { status: 404 });

  let slug = toSlug;
  if (!slug) slug = path.basename(id, ".md");

  let existingBody = "\n";
  let oldFrontmatter: Record<string, unknown> = {};
  try {
    const raw = fs.readFileSync(srcAbs, "utf8");
    const parsed = parseFrontmatter(raw);
    existingBody = "\n" + (parsed.content || "");
    oldFrontmatter = (parsed.data as Record<string, unknown>) || {};
  } catch {
    // best-effort body extraction; fall through with defaults
  }

  const card = deriveCard(existingBody);
  const title = (oldFrontmatter.title as string) || card.h1 || slug;

  let result: ScaffoldResult;
  try {
    result = scaffoldItem(toKind, { slug, title, intelDomain: toIntelDomain }, existingBody);
  } catch (err) {
    const message = (err as Error).message;
    log.warn(`move-inbox failed`, { id, toKind, error: message });
    const status = message.startsWith("forbidden") ? 403 : message.startsWith("already exists") ? 409 : 400;
    return NextResponse.json({ error: message }, { status });
  }

  try {
    fs.unlinkSync(srcAbs);
  } catch (err) {
    const message = (err as Error).message;
    log.warn(`move-inbox source-delete failed`, { id, error: message });
    return NextResponse.json({
      ok: true,
      ...result,
      warning: `created destination but failed to delete source: ${message}`,
      counts: processingCounts(),
    });
  }
  invalidateLinkCache();
  log.info(`moved inbox item`, { from: id, to: result.id });
  return NextResponse.json({ ok: true, ...result, counts: processingCounts() });
}
