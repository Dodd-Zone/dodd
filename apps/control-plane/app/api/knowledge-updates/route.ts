import { updateDecided, recordingDecision } from "@/lib/review-record";
import { NextResponse } from "next/server";
import { WORKSPACE_ROOT } from "@/lib/config";
import { sameOriginBrowserRequest } from "@/lib/dashboard-request";
import { knowledgeUpdateResponse } from "@/lib/knowledge-updates-api";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };
export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  // Without a proposalId, GET lists the project's proposals, newest first.
  const result = knowledgeUpdateResponse(query.has("proposalId")
    ? { action: "get", project: query.get("project"), proposalId: query.get("proposalId") }
    : { action: "list", project: query.get("project") }, WORKSPACE_ROOT);
  return NextResponse.json(result.body, { status: result.status, headers });
}
export async function POST(request: Request) {
  return recordingDecision(decide, updateDecided)(request, undefined);
}

async function decide(request: Request) {
  // Existing middleware guards writes. Bound streamed JSON before parsing it. Only the
  // dashboard page's own request (same-origin browser, trusted host) may apply.
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") return NextResponse.json({ error: "JSON is required" }, { status: 415, headers });
  const reader = request.body?.getReader();
  if (!reader) return NextResponse.json({ error: "A body is required" }, { status: 400, headers });
  const parts: Uint8Array[] = []; let size = 0;
  try {
    for (;;) { const chunk = await reader.read(); if (chunk.done) break; size += chunk.value.byteLength; if (size > 8 * 1024 * 1024) { /* not awaited: the copy made for the feed's line holds the stream too */ void reader.cancel().catch(() => {}); return NextResponse.json({ error: "Request is too large" }, { status: 413, headers }); } parts.push(chunk.value); }
    const result = knowledgeUpdateResponse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(parts))), WORKSPACE_ROOT, { ownerClick: sameOriginBrowserRequest(request) });
    return NextResponse.json(result.body, { status: result.status, headers });
  } catch { return NextResponse.json({ error: "The request could not be read as JSON" }, { status: 400, headers }); }
  finally { reader.releaseLock(); }
}
