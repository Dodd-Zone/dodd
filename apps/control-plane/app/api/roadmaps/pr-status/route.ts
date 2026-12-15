import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { NextResponse } from "next/server";
import { writeFileAtomic } from "@dodd/core-lib/fs-atomic";
import { withoutMcpBridgeCredentials } from "@dodd/core-lib/mcp-bridge-env";
import { getRoadmap } from "@dodd/roadmaps";
import { CONTENT_ROOT, STATE_ROOT } from "@/lib/config";
import { bumpContentGeneration } from "@/lib/content-watch";

const execFileAsync = promisify(execFile);
const PR_URL_RE = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/pull\/(\d+)/i;
const TTL_MS = 5 * 60_000;

interface CachedPr {
  state: string;
  draft?: boolean;
  checkedAt: string;
}

export async function POST(req: Request) {
  let body: { slug?: unknown } = {};
  try {
    body = ((await req.json()) ?? {}) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const slug = typeof body.slug === "string" ? body.slug : "";
  const roadmap = slug ? getRoadmap(CONTENT_ROOT, STATE_ROOT, slug) : null;
  if (!roadmap) return NextResponse.json({ error: "Roadmap not found" }, { status: 404 });

  const prUrls = new Set<string>();
  for (const s of roadmap.streams) {
    for (const p of s.phases) {
      for (const it of p.items) {
        for (const u of it.links ?? []) {
          if (PR_URL_RE.test(u)) prUrls.add(u);
        }
      }
    }
  }

  const cacheFile = path.join(STATE_ROOT, "cache", "roadmap-prs.json");
  let cache: Record<string, CachedPr> = {};
  if (existsSync(cacheFile)) {
    try {
      cache = JSON.parse(readFileSync(cacheFile, "utf8")) as Record<string, CachedPr>;
    } catch {
      cache = {};
    }
  }

  const now = Date.now();
  const toFetch = [...prUrls].filter((u) => {
    const hit = cache[u.toLowerCase()];
    if (!hit) return true;
    if (hit.state === "merged") return false;
    const age = now - Date.parse(hit.checkedAt);
    return !Number.isFinite(age) || age > TTL_MS;
  }).slice(0, 25);

  if (!toFetch.length) return NextResponse.json({ updated: 0, total: prUrls.size });

  let updated = 0;
  const queue = [...toFetch];
  const workers = Array.from({ length: Math.min(4, queue.length) }, async () => {
    while (queue.length) {
      const url = queue.shift()!;
      const m = PR_URL_RE.exec(url);
      if (!m) continue;
      try {
        const { stdout } = await execFileAsync(
          "gh",
          ["pr", "view", m[2], "--repo", m[1], "--json", "state,isDraft"],
          { timeout: 5000, env: withoutMcpBridgeCredentials(process.env) },
        );
        const parsed = JSON.parse(stdout) as { state?: string; isDraft?: boolean };
        if (parsed.state) {
          cache[url.toLowerCase()] = {
            state: parsed.state.toLowerCase(),
            draft: parsed.isDraft === true,
            checkedAt: new Date().toISOString(),
          };
          updated += 1;
        }
      } catch {
        /* gh missing, offline, or private repo inaccessible: skip silently */
      }
    }
  });
  await Promise.all(workers);

  if (updated > 0) {
    mkdirSync(path.dirname(cacheFile), { recursive: true });
    writeFileAtomic(cacheFile, JSON.stringify(cache, null, 2) + "\n");
    bumpContentGeneration();
  }

  return NextResponse.json({ updated, total: prUrls.size });
}
