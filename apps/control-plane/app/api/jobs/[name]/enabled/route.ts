import { NextResponse } from "next/server";
import { setJobEnabledByName } from "@/lib/jobs";

// POST /api/jobs/[name]/enabled  body { enabled: boolean | null }
// Enable/disable the job's local scheduling; null clears the override (config
// default). Returns the effective enabled state.
export async function POST(req: Request, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params;
  let body: { enabled?: unknown } = {};
  try {
    const parsed = await req.json();
    if (parsed && typeof parsed === "object") body = parsed;
  } catch {
    /* empty/invalid body -> {} -> clears the override */
  }
  if (body.enabled !== undefined && body.enabled !== null && typeof body.enabled !== "boolean") {
    return NextResponse.json({ error: "enabled must be true, false or null" }, { status: 400 });
  }
  try {
    const result = setJobEnabledByName(name, (body.enabled as boolean | null | undefined) ?? null);
    return NextResponse.json(result);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
