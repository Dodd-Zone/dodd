// GET /api/inbound — unified inbound feed: every module source declared with
// page: inbound (in the core: GitHub, Jira, Slack, Calendar). Sources declared
// with page: pulse, such as a CI build tree, render on Pulse instead.
//
// The implementation lives in lib/data/inbound.ts so that server
// components can call it directly rather than making an HTTP request to
// this process. This route remains for client-side consumers.

import { NextResponse } from "next/server";

import { buildInboundFeed } from "@/lib/data/inbound";

export async function GET() {
  return NextResponse.json(await buildInboundFeed());
}
