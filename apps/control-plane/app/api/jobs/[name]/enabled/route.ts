import { NextResponse } from "next/server";
import { setJobEnabledByName } from "@/lib/jobs";
import { maskSecrets } from "@/lib/mask-secrets.mjs";

// POST /api/jobs/[name]/enabled  body { enabled: boolean | null }
// Enable/disable the job's local scheduling; null clears the override (config default). A body that can't
// be read, or has no `enabled`, changes nothing (400). Returns the effective enabled state.
export async function POST(req: Request, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params;
  const body = await req.json().catch(() => null);
  const enabled: unknown = body?.enabled;
  if (enabled !== null && typeof enabled !== "boolean") {
    return NextResponse.json({ error: "enabled must be true, false or null" }, { status: 400 });
  }
  try {
    const result = setJobEnabledByName(name, enabled);
    return NextResponse.json(result);
  } catch (e) {
    return NextResponse.json({ error: maskSecrets((e as Error).message) }, { status: 400 });
  }
}
