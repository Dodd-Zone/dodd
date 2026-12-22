// POST /api/projects/<KEY>/feeds: fetch the feeds of the project's Overview widgets again and
// cache them (the page's Refresh button; opening the page only reads the cache). It sends
// requests with this machine's feed credentials, so only the dashboard page may call it
// (403 `browser-only`). 404 for an unknown key. 200 { updated, total, error? }: `error` names
// each feed that could not be read and why.

import { NextResponse } from "next/server";
import { PROJECT_KEY, readProjectDocuments } from "@dodd/core-lib/project-identity";
import { refreshFeed } from "@dodd/project-context/project-feeds";
import { WORKSPACE_ROOT } from "@/lib/config";
import { sameOriginBrowserRequest } from "@/lib/dashboard-request";
import { widgetFeeds } from "@/lib/project-widgets";

/** The run a project already has: a second press or tab waits for it instead of sending every request twice. */
const running = new Map<string, Promise<Record<string, unknown>>>();

export async function POST(req: Request, { params }: { params: Promise<{ key: string }> }) {
  if (!sameOriginBrowserRequest(req)) return NextResponse.json({ error: "Only the project page itself refreshes its feeds.", code: "browser-only" }, { status: 403 });
  const { key } = await params;
  if (!PROJECT_KEY.test(key)) return NextResponse.json({ error: "bad project key" }, { status: 400 });
  const record = readProjectDocuments(WORKSPACE_ROOT, () => {}).canonical.find(({ manifest }) => manifest.key === key);
  if (!record) return NextResponse.json({ error: `no project ${key}` }, { status: 404 });
  const run = running.get(key) ?? refresh(key, widgetFeeds(record.manifest.ui?.widgets)).finally(() => running.delete(key));
  running.set(key, run);
  return NextResponse.json(await run);
}

async function refresh(key: string, feeds: string[]): Promise<Record<string, unknown>> {
  const results = await Promise.all(feeds.map(async (name) => ({ name, state: await refreshFeed(WORKSPACE_ROOT, key, name, { force: true }) })));
  const failed = results.flatMap(({ name, state }) => (state.state === "ok" ? [] : [`${name} (${state.state === "error" ? state.reason : state.state})`]));
  return { updated: feeds.length - failed.length, total: feeds.length, ...(failed.length ? { error: `Could not refresh: ${failed.join(", ")}.` } : {}) };
}
