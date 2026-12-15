import path from "path";
import fs from "fs";
import { parseFrontmatter, stringifyFrontmatter } from "@/lib/frontmatter.mjs";
import { writeFileAtomic } from "@dodd/core-lib";
import { NextResponse } from "next/server";

import { recordActivity } from "@dodd/tasks";
import { CONTENT_ROOT, STATE_ROOT } from "@/lib/config";
import { invalidateLinkCache } from "@/lib/links";
import { makeLogger } from "@/lib/logger";
import { missionStatuses } from "@/lib/capture";
import { directChild } from "@/lib/safe-slug";

const log = makeLogger("missions");

// Mirrors src/capture.js — the canonical mission lifecycle states.

// Pin any Date-valued frontmatter field to YYYY-MM-DD (js-yaml otherwise emits full ISO).
function pinDates(data: Record<string, unknown>): void {
  for (const k of Object.keys(data)) {
    if (data[k] instanceof Date) data[k] = (data[k] as Date).toISOString().slice(0, 10);
  }
}

// Change a mission's lifecycle status. Missions are flat (content/missions/<slug>/);
// status lives in README frontmatter, so a status change is a frontmatter edit — the
// folder never moves. `fromStatus` is accepted for the client's confirm UX but the
// current status is read authoritatively from frontmatter.
// `kind: "initiative"` does the same for a meta initiative
// (content/meta/initiatives/<slug>/README.md); without it the slug is a mission.
export async function POST(req: Request) {
  let body: { slug?: string; toStatus?: string; kind?: string } = {};
  try {
    body = (await req.json()) || {};
  } catch {
    body = {};
  }
  const { slug, toStatus } = body;
  if (body.kind !== undefined && body.kind !== "mission" && body.kind !== "initiative") {
    return NextResponse.json({ error: "kind must be mission or initiative" }, { status: 400 });
  }
  const initiative = body.kind === "initiative";
  const folder = initiative ? `meta/initiatives/${slug}` : `missions/${slug}`;
  const noun = initiative ? "initiative" : "mission";
  if (!slug || !toStatus) {
    return NextResponse.json({ error: "missing slug / toStatus" }, { status: 400 });
  }
  const statuses = missionStatuses();
  if (!statuses.includes(toStatus)) {
    return NextResponse.json({ error: `invalid status (must be one of: ${statuses.join(", ")})` }, { status: 400 });
  }
  // The old regex accepted "." and "..", which resolve to missions/ or the content root itself.
  // directChild also requires the slug to resolve to a direct child folder of its parent.
  const slugDir = directChild(path.join(CONTENT_ROOT, ...(initiative ? ["meta", "initiatives"] : ["missions"])), slug);
  if (!slugDir) {
    return NextResponse.json({ error: "invalid slug" }, { status: 400 });
  }
  const readmePath = path.join(slugDir, "README.md");
  if (!fs.existsSync(readmePath)) {
    return NextResponse.json({ error: `${noun} not found: ${folder}` }, { status: 404 });
  }

  let parsed;
  try {
    parsed = parseFrontmatter(fs.readFileSync(readmePath, "utf8"));
  } catch (err) {
    return NextResponse.json({ error: `failed to read ${noun} frontmatter: ${(err as Error).message}` }, { status: 500 });
  }
  const fromStatus = (parsed.data.status as string) || null;
  if (fromStatus === toStatus) {
    return NextResponse.json({ error: `${noun} is already ${toStatus}` }, { status: 400 });
  }

  parsed.data.status = toStatus;
  pinDates(parsed.data);
  try {
    writeFileAtomic(readmePath, stringifyFrontmatter(parsed.content, parsed.data));
  } catch (err) {
    log.error(`${noun} status change failed`, { slug, fromStatus, toStatus, error: (err as Error).message });
    return NextResponse.json({ error: `status change failed: ${(err as Error).message}` }, { status: 500 });
  }

  invalidateLinkCache();
  const newId = `${folder}/README.md`;
  log.info(`${noun} status changed`, { slug, from: fromStatus, to: toStatus });
  recordActivity(STATE_ROOT, { kind: `${noun}.status`, ref: slug, title: String(parsed.data.title ?? slug), detail: `${fromStatus ?? "none"} -> ${toStatus}`, href: `/library?item=${encodeURIComponent(newId)}` });
  return NextResponse.json({ ok: true, newId, slug, from: fromStatus, to: toStatus });
}
