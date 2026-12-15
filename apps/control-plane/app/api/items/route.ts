// GET /api/items — list items with optional view/kind/job/status/tag/q filters.
// Mirrors src/routes/items.js (router.get('/api/items', ...)) byte-for-byte.

import { NextResponse } from "next/server";

import { itemsList, loadViewsConfig, applyView, applySearch } from "@/lib/scan";

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const viewId = searchParams.get("view");
  const kind = searchParams.get("kind");
  const job = searchParams.get("job");
  const status = searchParams.get("status");
  const tag = searchParams.get("tag");
  const q = searchParams.get("q");

  let items = itemsList();

  if (viewId) {
    const views = loadViewsConfig();
    const view = views.find((v) => v.id === viewId);
    if (!view) return NextResponse.json({ error: `unknown view: ${viewId}` }, { status: 404 });
    items = applyView(items, view);
  }

  if (kind) items = items.filter((it) => it.kind === kind);
  if (job) items = items.filter((it) => it.job === job);
  if (status) items = items.filter((it) => it.status === status);
  if (tag) {
    items = items.filter((it) =>
      (it.tags || []).map((t) => String(t).toLowerCase()).includes(String(tag).toLowerCase())
    );
  }
  items = applySearch(items, q);

  const byKind: Record<string, number> = {};
  for (const it of items) byKind[it.kind] = (byKind[it.kind] || 0) + 1;

  return NextResponse.json({
    counts: {
      total: items.length,
      unread: items.filter((it) => it.kind === "report" && !it.reviewed).length,
      byKind,
    },
    items,
  });
}
