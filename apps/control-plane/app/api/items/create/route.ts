// POST /api/items/create — quick-capture a new markdown item.
// Mirrors src/routes/items.js (router.post('/api/items/create', ...)) byte-for-byte.

import { NextResponse } from "next/server";

import { captureKinds, isCaptureKind, scaffoldItem } from "@/lib/capture";
import { makeLogger } from "@/lib/logger";

const log = makeLogger("items");

export async function POST(req: Request) {
  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) || {};
  } catch {
    body = {};
  }
  const { kind, slug, title, intelDomain } = body as {
    kind?: string;
    slug?: string;
    title?: string;
    intelDomain?: string;
  };

  if (!kind || !slug) return NextResponse.json({ error: "missing kind / slug" }, { status: 400 });
  if (!isCaptureKind(kind)) {
    return NextResponse.json(
      { error: `unsupported kind: ${kind}. allowed: ${captureKinds().join(", ")}` },
      { status: 400 }
    );
  }
  try {
    const result = scaffoldItem(kind, { slug, title, intelDomain });
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    const message = (err as Error).message;
    log.warn(`create failed`, { kind, slug, error: message });
    const status = message.startsWith("forbidden") ? 403 : message.startsWith("already exists") ? 409 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
