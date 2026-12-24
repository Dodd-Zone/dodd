// GET /manifest.webmanifest: lib/phone-manifest.ts as a web app manifest.
import { phoneManifest } from "@/lib/phone-manifest";

export function GET() {
  return new Response(JSON.stringify(phoneManifest()), { headers: { "content-type": "application/manifest+json" } });
}
