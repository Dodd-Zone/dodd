import path from "path";
import fs from "fs";
import { isDeepStrictEqual } from "util";
import { parseFrontmatter, stringifyFrontmatter } from "@/lib/frontmatter.mjs";
import { FileChangedError, replaceFile } from "@dodd/core-lib/fs-atomic";
import { HeaderTooLargeError, patchFrontmatter } from "@dodd/core-lib/frontmatter";
import { readToWrite } from "@dodd/core-lib/read-to-write";
import { NextResponse } from "next/server";

import { recordActivity } from "@dodd/tasks";
import { CONTENT_ROOT, STATE_ROOT } from "@/lib/config";
import { cantRead, codeOf, why } from "@/lib/data/read-error";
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

/** A status on a line of its own: its name, the value, and a comment after it. */
const STATUS_LINE = /^(status[ \t]*:)[ \t]*(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s"'#][^\r\n#]*?)?([ \t]+#[^\r\n]*|[ \t]*)$/m;

/** The README with another status and nothing else changed: only the value, else its line or a new one. Each is used only if the file then reads the same but for the status; if none does, the header is written anew as a whole. */
function withStatus(raw: string, status: string): string {
  const { data, content } = parseFrontmatter(raw);
  // Words or a list between two lines of --- have no fields: they stay, below a header of their own.
  if (typeof data !== "object" || Array.isArray(data)) return patchFrontmatter(raw, { status });
  for (const change of [() => raw.replace(STATUS_LINE, (_, name: string, rest: string) => `${name} ${status}${rest}`), () => patchFrontmatter(raw, { status })]) {
    try {
      const changed = change(), is = parseFrontmatter(changed);
      if (is.content === content && isDeepStrictEqual(is.data, { ...data, status })) return changed;
    } catch {
      // the next way
    }
  }
  data.status = status;
  pinDates(data);
  return stringifyFrontmatter(content, data);
}

/** The folder of this name in `parent`, its name as the listing has it; null when there is none. */
function folderIn(parent: string, name: unknown): string | null {
  try {
    const found = fs.readdirSync(parent, { withFileTypes: true }).find((e) => e.isDirectory() && e.name === name);
    return found ? path.join(parent, found.name) : null;
  } catch {
    return null;
  }
}

// Change a mission's lifecycle status. Missions are flat (content/missions/<slug>/);
// status lives in README frontmatter, so a status change is a frontmatter edit — the
// folder never moves. The current status is read from the file; `fromStatus`, when given,
// is the one the owner saw: where another one stands there by now, nothing is changed.
export async function POST(req: Request) {
  let body: { slug?: string; fromStatus?: string | null; toStatus?: string } = {};
  try {
    body = (await req.json()) || {};
  } catch {
    body = {};
  }
  const { slug, toStatus, fromStatus: seen } = body;
  const folder = `missions/${slug}`;
  const noun = "mission";
  if (!slug || !toStatus) {
    return NextResponse.json({ error: "missing slug / toStatus" }, { status: 400 });
  }
  const statuses = missionStatuses();
  if (!statuses.includes(toStatus)) {
    return NextResponse.json({ error: `invalid status (must be one of: ${statuses.join(", ")})` }, { status: 400 });
  }
  // The old regex accepted "." and "..", which resolve to missions/ or the content root itself.
  // directChild also requires the slug to resolve to a direct child folder of its parent.
  // A folder that is there may have a name it refuses (a space, another alphabet): it is taken from the listing, so it leads nowhere else.
  const missions = path.join(CONTENT_ROOT, "missions");
  const slugDir = directChild(missions, slug) ?? folderIn(missions, slug);
  if (!slugDir) {
    return NextResponse.json({ error: "invalid slug" }, { status: 400 });
  }
  const readmePath = path.join(slugDir, "README.md");

  // What the page shows of a failure is in plain words, without a path of this PC; the log has the rest.
  let raw, parsed;
  try {
    raw = readToWrite(readmePath, `content/${folder}/README.md`);
    parsed = parseFrontmatter(raw);
  } catch (err) {
    if (codeOf(err) === "ENOENT") return NextResponse.json({ error: `the ${noun} is not there any more. It may have been renamed or deleted.` }, { status: 404 });
    log.error(`${noun} status change failed`, { slug, toStatus, error: (err as Error).message });
    return NextResponse.json({ error: cantRead(`${folder}/README.md`, err) }, { status: 500 });
  }
  // Read as the pages read it, so that the status they show is the one compared here.
  const fromStatus = typeof parsed.data.status === "string" ? parsed.data.status.trim() || null : null;
  if (fromStatus === toStatus) {
    return NextResponse.json({ error: `${noun} is already ${toStatus}` }, { status: 400 });
  }
  if (seen && seen !== (fromStatus ?? "draft")) {
    return NextResponse.json({ error: `it was changed elsewhere and is ${fromStatus ?? "draft"} now` }, { status: 409 });
  }

  try {
    replaceFile(readmePath, raw, withStatus(raw, toStatus));
  } catch (err) {
    if (err instanceof FileChangedError) return NextResponse.json({ error: "its README was changed by another program at this moment. Nothing was changed here; try again." }, { status: 409 });
    log.error(`${noun} status change failed`, { slug, fromStatus, toStatus, error: (err as Error).message });
    const todo = err instanceof HeaderTooLargeError ? "Shorten it, then try again." : "Another program may be using the file. Try again in a moment.";
    return NextResponse.json({ error: `its README can't be written: ${why(err)}. ${todo}` }, { status: 500 });
  }

  invalidateLinkCache();
  const newId = `${folder}/README.md`;
  log.info(`${noun} status changed`, { slug, from: fromStatus, to: toStatus });
  recordActivity(STATE_ROOT, { kind: `${noun}.status`, ref: slug, title: String(parsed.data.title ?? slug), detail: `${fromStatus ?? "none"} -> ${toStatus}`, href: `/library?item=${encodeURIComponent(newId)}` });
  return NextResponse.json({ ok: true, newId, slug, from: fromStatus, to: toStatus });
}
