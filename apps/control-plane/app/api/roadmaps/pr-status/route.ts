// POST /api/roadmaps/pr-status { slug, force? }: ask gh for the state of a roadmap's pull
// requests and cache it. Only the page's Refresh button calls it; opening a page never does.
// `force` also asks about states checked less than 5 minutes ago; a merged one is final.
// 200 { updated, total, failed, error? }: `error` says why gh could not be asked.

import { execFile } from "node:child_process";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { NextResponse } from "next/server";
import { writeFileAtomic } from "@dodd/core-lib/fs-atomic";
import { withoutMcpBridgeCredentials } from "@dodd/core-lib/mcp-bridge-env";
import { getRoadmap } from "@dodd/roadmaps";
import { CONTENT_ROOT, STATE_ROOT } from "@/lib/config";
import { bumpContentGeneration } from "@/lib/content-watch";
import { PR_URL_RE, prCacheFile, readPrCacheFile, roadmapPrUrls } from "@/lib/roadmap-pr";

const execFileAsync = promisify(execFile);
const TTL_MS = 5 * 60_000;
const BATCH = 25;

/** `gh <args>`, or the Node script DODD_GH_BIN names (tests). */
function gh(args: string[]) {
  const env = withoutMcpBridgeCredentials(process.env);
  const fake = env.DODD_GH_BIN;
  return execFileAsync(fake ? process.execPath : "gh", fake ? [fake, ...args] : args, { timeout: 5000, env, windowsHide: true });
}

export async function POST(req: Request) {
  let body: { slug?: unknown; force?: unknown } = {};
  try {
    body = ((await req.json()) ?? {}) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const slug = typeof body.slug === "string" ? body.slug : "";
  const roadmap = slug ? getRoadmap(CONTENT_ROOT, STATE_ROOT, slug) : null;
  if (!roadmap) return NextResponse.json({ error: "Roadmap not found" }, { status: 404 });

  const prUrls = roadmapPrUrls(roadmap);
  const cache = readPrCacheFile(STATE_ROOT);
  const now = Date.now();
  const checkedAt = (u: string) => Date.parse(cache[u.toLowerCase()]?.checkedAt ?? "") || 0;
  // Never checked and longest ago first, so repeated presses reach every one of a long roadmap.
  const toFetch = prUrls
    .filter((u) => {
      const hit = cache[u.toLowerCase()];
      if (!hit) return true;
      if (hit.state === "merged") return false;
      return body.force === true || now - checkedAt(u) > TTL_MS;
    })
    .sort((a, b) => checkedAt(a) - checkedAt(b))
    .slice(0, BATCH);

  let updated = 0;
  let failed = 0;
  let missing = false;
  const queue = [...toFetch];
  const workers = Array.from({ length: Math.min(4, queue.length) }, async () => {
    while (queue.length && !missing) {
      const url = queue.shift()!;
      const m = PR_URL_RE.exec(url)!;
      try {
        const { stdout } = await gh(["pr", "view", m[2], "--repo", m[1], "--json", "state,isDraft"]);
        const parsed = JSON.parse(stdout) as { state?: string; isDraft?: boolean };
        if (!parsed.state) throw new Error("no state");
        cache[url.toLowerCase()] = { state: parsed.state.toLowerCase(), draft: parsed.isDraft === true, checkedAt: new Date().toISOString() };
        updated += 1;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") missing = true;
        failed += 1;
      }
    }
  });
  await Promise.all(workers);

  if (updated > 0) {
    const file = prCacheFile(STATE_ROOT);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileAtomic(file, JSON.stringify(cache, null, 2) + "\n");
    bumpContentGeneration();
  }

  const error = missing
    ? "GitHub CLI (gh) is not installed, so nothing could be checked."
    : failed
      ? `gh could not check ${failed} of ${toFetch.length} pull requests: offline, signed out or without access.`
      : undefined;
  return NextResponse.json({ updated, total: prUrls.length, failed: missing ? toFetch.length - updated : failed, ...(error ? { error } : {}) });
}
