// POST /api/roadmaps/pr-status { slug, force? }: ask gh for the state of a roadmap's pull
// requests and cache it. Only the page's Refresh button calls it; opening a page never does.
// `force` also asks about states checked less than 5 minutes ago; a merged one is final.
// 200 { updated, total, failed, left, note?, error? }: `left` is how many a press did not reach
// (`note` says so), `error` why gh could not be asked.

import { execFile } from "@dodd/core-lib/child-process";
import { ghStart } from "@dodd/core-lib/program-paths";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { NextResponse } from "next/server";
import { writeFileAtomic } from "@dodd/core-lib/fs-atomic";
import { getRoadmap } from "@dodd/roadmaps";
import { CONTENT_ROOT, STATE_ROOT } from "@/lib/config";
import { bumpContentGeneration } from "@/lib/content-watch";
import { type CachedPr, PR_URL_RE, prCacheFile, readPrCacheFile, roadmapPrUrls } from "@/lib/roadmap-pr";

const execFileAsync = promisify(execFile);
const TTL_MS = 5 * 60_000;
const BATCH = 25;
/** When each address was last asked for, answered or not: one that always fails goes to the back of the line. */
const triedAt = new Map<string, number>();
/** The run a roadmap already has: a second press or tab waits for it instead of starting more gh processes. */
const running = new Map<string, Promise<Record<string, unknown>>>();

/** `gh <args>`, or the Node script DODD_GH_BIN names (tests). */
function gh(args: string[]) {
  const env = { ...process.env };
  const fake = env.DODD_GH_BIN;
  const options = { timeout: 5000, env, windowsHide: true };
  if (fake) return execFileAsync(process.execPath, [fake, ...args], options);
  const { command, cwd } = ghStart(env);
  return execFileAsync(command, args, { ...options, cwd });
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

  const key = `${slug}\n${body.force === true}`;
  const run = running.get(key) ?? refresh(roadmapPrUrls(roadmap), body.force === true).finally(() => running.delete(key));
  running.set(key, run);
  return NextResponse.json(await run);
}

async function refresh(prUrls: string[], force: boolean): Promise<Record<string, unknown>> {
  const cache = readPrCacheFile(STATE_ROOT);
  const now = Date.now();
  const checkedAt = (u: string) => Date.parse(cache[u.toLowerCase()]?.checkedAt ?? "") || 0;
  const lastAsked = (u: string) => Math.max(checkedAt(u), triedAt.get(u.toLowerCase()) ?? 0);
  // Never asked and longest ago first, so repeated presses reach every one of a long roadmap.
  const due = prUrls
    .filter((u) => {
      const hit = cache[u.toLowerCase()];
      if (!hit) return true;
      if (hit.state === "merged") return false;
      return force || now - checkedAt(u) > TTL_MS;
    })
    .sort((a, b) => lastAsked(a) - lastAsked(b));
  const toFetch = due.slice(0, BATCH);
  const left = due.slice(BATCH).filter((u) => now - lastAsked(u) > TTL_MS).length;
  const fresh: Record<string, CachedPr> = {};

  let updated = 0;
  let failed = 0;
  let missing = false;
  const queue = [...toFetch];
  const workers = Array.from({ length: Math.min(4, queue.length) }, async () => {
    while (queue.length && !missing) {
      const url = queue.shift()!;
      const m = PR_URL_RE.exec(url)!;
      triedAt.set(url.toLowerCase(), Date.now());
      try {
        const { stdout } = await gh(["pr", "view", m[2], "--repo", m[1], "--json", "state,isDraft"]);
        const parsed = JSON.parse(stdout) as { state?: string; isDraft?: boolean };
        if (!parsed.state) throw new Error("no state");
        fresh[url.toLowerCase()] = { state: parsed.state.toLowerCase(), draft: parsed.isDraft === true, checkedAt: new Date().toISOString() };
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
    // Read again: another roadmap's Refresh may have written since this one began.
    writeFileAtomic(file, JSON.stringify({ ...readPrCacheFile(STATE_ROOT), ...fresh }, null, 2) + "\n");
    bumpContentGeneration();
  }

  const error = missing
    ? "GitHub CLI (gh) is not installed, so nothing could be checked."
    : failed
      ? `gh could not check ${failed} of ${toFetch.length} pull requests: offline, signed out or without access.`
      : undefined;
  const note = left && !missing ? `Asked about ${toFetch.length} pull requests, ${left} left: press Refresh again.` : undefined;
  return { updated, total: prUrls.length, failed: missing ? toFetch.length - updated : failed, left, ...(note ? { note } : {}), ...(error ? { error } : {}) };
}
