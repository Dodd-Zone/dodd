// GET /api/projects/:key/documents/:tab: a report tab's document (with `?v=<stamp>` only the one
// that the page speaks of, 409 otherwise), or `app?rev=<digest>` for the trusted app (the approved revision only; 409 otherwise). The policy is in the response
// headers and includes `sandbox`, so the document has an opaque origin even when this URL is
// opened directly in a tab. docs/project-hub.md, gh-contract 4.3.
import { NextResponse } from "next/server";
import { PROJECT_KEY } from "@dodd/core-lib/project-identity";
import { readProjectRecord } from "@dodd/project-context/project-files";
import { WORKSPACE_ROOT } from "@/lib/config";
import { appDocument, documentHeaders, errorDocument, reportDocument } from "@/lib/project-documents";

export const dynamic = "force-dynamic";
// A refusal is shown inside the frame, so it is an error document under the same policy, not JSON.
const refuse = (status: number, reason: string) => new NextResponse(errorDocument("This page cannot be shown", reason).html, { status, headers: documentHeaders([]) });

export async function GET(req: Request, { params }: { params: Promise<{ key: string; tab: string }> }) {
  const { key, tab } = await params;
  if (!PROJECT_KEY.test(key) || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(tab)) return refuse(400, "bad project or tab");
  // Lenient: another project's invalid project.yaml does not block this one.
  const read = readProjectRecord(WORKSPACE_ROOT, key);
  if (read.status === "invalid") return refuse(409, `The project.yaml of ${key} cannot be read. Fix it on the Settings tab or in the file, then reload.`);
  if (read.status !== "ok") return refuse(404, `There is no project ${key}.`);
  const record = read.record;
  const asked = new URL(req.url).searchParams;
  const doc = tab === "app" ? appDocument(WORKSPACE_ROOT, record, asked.get("rev")) : reportDocument(WORKSPACE_ROOT, record, tab, asked.get("v"));
  if (!doc.ok) return refuse(doc.status, doc.reason);
  return new NextResponse(doc.html, { status: 200, headers: documentHeaders(doc.hashes) });
}
