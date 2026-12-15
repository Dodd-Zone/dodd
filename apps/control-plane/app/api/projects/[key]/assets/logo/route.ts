// GET /api/projects/:key/assets/logo — the project's logo, only when the manifest names one that passes the
// checks (a relative path inside the project folder with no link in it, at most 256 KiB, an image by its
// signature). Shown only through <img>. The response carries its own policy, so an SVG opened directly in a
// tab cannot run script in the dashboard's origin: `sandbox` gives it an opaque origin and nothing may load.

import path from "node:path";
import { NextResponse } from "next/server";
import { PROJECT_KEY, readProjectDocuments } from "@dodd/core-lib/project-identity";
import { WORKSPACE_ROOT } from "@/lib/config";
import { readProjectLogo } from "@/lib/project-branding";

const POLICY = {
  "Content-Security-Policy": "sandbox; default-src 'none'",
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Cache-Control": "no-store",
};

export async function GET(_req: Request, { params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  const refuse = (status: number) => new NextResponse(null, { status, headers: POLICY });
  if (!PROJECT_KEY.test(key)) return refuse(400);
  try {
    const record = readProjectDocuments(WORKSPACE_ROOT, () => {}).canonical.find(({ manifest }) => manifest.key === key);
    const logo = record?.manifest.branding?.logo;
    if (!record || !logo) return refuse(404);
    const read = readProjectLogo(path.join(WORKSPACE_ROOT, record.directory), logo);
    if (!read.ok) return refuse(404);
    return new NextResponse(new Uint8Array(read.bytes), { headers: { ...POLICY, "Content-Type": read.type } });
  } catch {
    return refuse(404);
  }
}
