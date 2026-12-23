import { NextResponse } from "next/server";
import { setJobNoteByName } from "@/lib/jobs";

// POST /api/jobs/[name]/note  body { note: string | null, before?: string }
// Why the job is set as it is here (why it is switched off, say), written to
// dodd.config.yaml as jobs.<name>.note; null or "" clears it. `before`: what stood there when
// the typing began; another note there by now is not replaced.
export async function POST(req: Request, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params;
  let body: { note?: unknown; before?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    /* empty body: clear */
  }
  const note = typeof body.note === "string" ? body.note.slice(0, 300) : null;
  try {
    return NextResponse.json(setJobNoteByName(name, note, typeof body.before === "string" ? body.before : undefined));
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
