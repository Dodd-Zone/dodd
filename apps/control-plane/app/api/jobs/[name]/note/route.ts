import { NextResponse } from "next/server";
import { setJobNoteByName } from "@/lib/jobs";
import { maskSecrets } from "@/lib/mask-secrets.mjs";

// POST /api/jobs/[name]/note  body { note: string | null, before?: string }
// Why the job is set as it is here (why it is switched off, say), written to
// dodd.config.yaml as jobs.<name>.note; null or "" clears it. `before`: what stood there when
// the typing began; another note there by now is not replaced. A body that can't be read, or has no `note`,
// changes nothing (400).
export async function POST(req: Request, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params;
  const body = await req.json().catch(() => null);
  const note: unknown = body?.note;
  if (note !== null && typeof note !== "string") {
    return NextResponse.json({ error: "note must be a string or null" }, { status: 400 });
  }
  // Dropping one that is no string would save the note without the check.
  const before: unknown = body.before;
  if (before !== undefined && typeof before !== "string") {
    return NextResponse.json({ error: "before must be a string" }, { status: 400 });
  }
  try {
    return NextResponse.json(setJobNoteByName(name, note?.slice(0, 300) ?? null, before));
  } catch (e) {
    return NextResponse.json({ error: maskSecrets((e as Error).message) }, { status: 400 });
  }
}
