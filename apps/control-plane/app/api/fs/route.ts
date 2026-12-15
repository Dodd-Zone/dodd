// POST /api/fs — the path picker (tasks' file references, projects' folders):
//   { op: "list", path? }  one folder's entries (sub-folders, then files) and,
//                           without a path, the places to start from
//   { op: "stat", paths }   whether each path is a folder, a file, or missing
//   { op: "reveal", path }  show a workspace or memory file in the file manager
//                           (the Lessons and Proposals pages' source paths)
// Names and kinds only; no file is read. list answers 403 for a folder outside the workspace,
// the org folder, the core and the repos beside it (DODD_FS_ROOTS adds more); stat reports
// such a path as "outside" without looking at it (S-24). POST, so the write guard in
// middleware.ts (loopback host, same origin) covers it.

import { NextResponse } from "next/server";
import { FsBrowseError, FsForbiddenError, listDir, places, revealPath, statPaths } from "@/lib/data/fs-browse";

export async function POST(req: Request) {
  let body: { op?: unknown; path?: unknown; paths?: unknown };
  try {
    body = ((await req.json()) ?? {}) as typeof body;
  } catch {
    return NextResponse.json({ error: "body must be JSON" }, { status: 400 });
  }
  if (body.op === "stat") {
    const paths = Array.isArray(body.paths) ? body.paths.filter((p): p is string => typeof p === "string" && p.length < 1000) : [];
    return NextResponse.json({ kinds: statPaths(paths) });
  }
  if (body.op === "list") {
    const roots = places();
    const start = typeof body.path === "string" && body.path.trim() ? body.path.trim() : roots[0]?.path;
    try {
      return NextResponse.json({ places: roots, ...listDir(start) });
    } catch (e) {
      if (e instanceof FsForbiddenError) return NextResponse.json({ error: e.message, places: roots }, { status: 403 });
      if (e instanceof FsBrowseError) return NextResponse.json({ error: e.message, places: roots }, { status: 404 });
      throw e;
    }
  }
  if (body.op === "reveal") {
    if (typeof body.path !== "string" || !body.path.trim() || body.path.length > 1000) return NextResponse.json({ error: "path is required" }, { status: 400 });
    try {
      revealPath(body.path.trim());
      return NextResponse.json({ ok: true });
    } catch (e) {
      if (e instanceof FsBrowseError) return NextResponse.json({ error: e.message }, { status: 400 });
      throw e;
    }
  }
  return NextResponse.json({ error: 'op is "list", "stat" or "reveal"' }, { status: 400 });
}
