import { NextResponse } from "next/server";
import { investigationExists, writeTriage } from "@/lib/investigations";
import type { TriagePatch, TriageStatus } from "@/lib/investigations";

const VALID_STATUS = new Set<TriageStatus>(["open", "active", "resolved"]);

// POST /api/investigations/[slug]/triage  body { status?, pinned?, linked?, lastReviewed? }
// Writes the patch into the README frontmatter (status / pinned / last_reviewed /
// linked), editing only those keys and leaving the body and every other field as
// they were. Returns the effective triage row read back from disk. 404 if the
// slug has no README (don't create a file for a phantom).
export async function POST(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;

  if (!investigationExists(slug)) {
    return NextResponse.json({ error: `unknown investigation: ${slug}` }, { status: 404 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400 });
  }
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;

  const patch: TriagePatch = {};
  if (b.status !== undefined) {
    if (!VALID_STATUS.has(b.status as TriageStatus)) {
      return NextResponse.json({ error: "status must be open|active|resolved" }, { status: 400 });
    }
    patch.status = b.status as TriageStatus;
  }
  if (b.pinned !== undefined) {
    if (typeof b.pinned !== "boolean") {
      return NextResponse.json({ error: "pinned must be a boolean" }, { status: 400 });
    }
    patch.pinned = b.pinned;
  }
  if (b.lastReviewed !== undefined) {
    if (b.lastReviewed !== null && typeof b.lastReviewed !== "string") {
      return NextResponse.json({ error: "lastReviewed must be a string or null" }, { status: 400 });
    }
    patch.lastReviewed = b.lastReviewed as string | null;
  }
  if (b.linked !== undefined) {
    if (!Array.isArray(b.linked) || b.linked.some((x) => typeof x !== "string")) {
      return NextResponse.json({ error: "linked must be an array of strings" }, { status: 400 });
    }
    patch.linked = (b.linked as string[]).map((s) => s.trim()).filter(Boolean);
  }

  try {
    return NextResponse.json(writeTriage(slug, patch));
  } catch (err) {
    return NextResponse.json({ error: `triage write failed: ${(err as Error).message}` }, { status: 500 });
  }
}
