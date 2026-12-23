// GET /api/library/picture?id=<its place in the workspace>: a picture that lies beside a document, for the <img> in its text. Only a picture
// by its first bytes, whatever its name says. The answer carries its own policy, as the logo of a project does: an SVG that is opened in a tab
// of its own runs no script in the dashboard's origin, and nothing in it is loaded.

import { pictureBytes } from "@/lib/pages/document";
import { sniffImage } from "@/lib/project-branding";

export const dynamic = "force-dynamic";

const POLICY = {
  "Content-Security-Policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'",
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Cache-Control": "no-store",
};

export function GET(req: Request): Response {
  const bytes = pictureBytes(new URL(req.url).searchParams.get("id") ?? "");
  const type = bytes && sniffImage(bytes);
  return type ? new Response(new Uint8Array(bytes), { headers: { ...POLICY, "Content-Type": type } }) : new Response(null, { status: 404, headers: POLICY });
}
