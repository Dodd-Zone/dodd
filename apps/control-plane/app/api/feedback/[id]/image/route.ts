// GET /api/feedback/:id/image — the picture the user added to a report. Shown only through <img>, with
// the response rules of a project's logo: its type from its bytes, and a policy that lets nothing in it run.

import { NextResponse } from "next/server";
import { readFeedbackImage } from "@dodd/tasks/feedback";
import { STATE_ROOT } from "@/lib/config";
import { isImageType } from "@/lib/feedback";
import { sniffImage } from "@/lib/project-branding";

const POLICY = {
  "Content-Security-Policy": "sandbox; default-src 'none'",
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Cache-Control": "no-store",
};

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const refuse = () => new NextResponse(null, { status: 404, headers: POLICY });
  try {
    const bytes = readFeedbackImage(STATE_ROOT, id);
    const type = bytes ? sniffImage(bytes) : null;
    return bytes && isImageType(type) ? new NextResponse(new Uint8Array(bytes), { headers: { ...POLICY, "Content-Type": type } }) : refuse();
  } catch {
    return refuse();
  }
}
