// POST /api/inbound/promote — "Promote to task" for one Inbound item.
// Body: { id, title?, project? }, `id` as the row has it ("<source>:<key>"). Only the dashboard's own page may call it (403 `browser-only`).
// 201 { task: { id, key, title, href }, created: true }; 200 the same with created: false when the item has a task.
// 404 the item isn't loaded; 409 { reason: "busy" } while the task store is locked, { reason: "unreadable" } when
// a source can't be read. The row is read from its source here: the request only names it, and may give the task
// another title or project. Nothing is sent to, or changed at, the item's source.

import fs from "node:fs";
import path from "node:path";

import { NextResponse } from "next/server";

import { parseInboundItemId } from "@dodd/core-lib/inbound-contract";
import { loadWorkspaceConfig } from "@dodd/jobs";
import { StoreBusyError, TaskValidationError } from "@dodd/tasks";

import { CACHE_ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { sameOriginBrowserRequest } from "@/lib/dashboard-request";
import { contributions } from "@/lib/data/contributions";
import { buildPackSources, collapseDuplicateRows, listedOnPage, type InboundRow } from "@/lib/data/inbound";
import { InboundUnreadableError, isMissing, promoteItem } from "@/lib/data/inbound-tasks";
import { shutModules } from "@/lib/data/overview";
import { withDeadline } from "@/lib/deadline";
import { invalidateLinkCache } from "@/lib/links";
import { makeLogger } from "@/lib/logger";

const log = makeLogger("inbound");
const SOURCE_WAIT_MS = 10_000;

const answer = (body: Record<string, unknown>, status: number) => NextResponse.json(body, { status });
const notLoaded = () => answer({ error: "That item isn't loaded." }, 404);

/** Is the file there and closed to us, or does a file stand where one of its folders belongs? */
function closed(file: string): boolean {
  try {
    fs.statSync(file);
    return false;
  } catch (error) {
    // Windows says "not there" for a path below a file, so the folders are asked, up to the first that is there.
    if (!isMissing(error) && (error as NodeJS.ErrnoException).code !== "ENOTDIR") return true;
  }
  for (let dir = path.dirname(file); dir !== path.dirname(dir); dir = path.dirname(dir)) {
    try {
      fs.readdirSync(dir);
      return false;
    } catch (error) {
      if (!isMissing(error)) return true;
    }
  }
  return false;
}

/** The row as its source gives it now. Throws InboundUnreadableError when the source can't say. */
async function itemOf(source: string, key: string): Promise<{ row: InboundRow; label: string } | null> {
  let found: ReturnType<typeof contributions>;
  try {
    found = contributions();
  } catch (error) {
    log.warn("the Inbound sources can't be read", { error: (error as Error).message });
    throw new InboundUnreadableError("The list of Inbound sources can't be read.");
  }
  const declared = found.inbound.find((s) => s.id === source);
  // Only what GET /api/inbound lists: not a source of the Pulse page or of a pack's own page.
  if (declared && (declared.page !== "inbound" || listedOnPage(source))) return null;
  if (!declared) {
    // The config says where modules are. Its loader answers a damaged file with an error, a closed one with silence.
    const config = loadWorkspaceConfig(WORKSPACE_ROOT);
    if (found.problems.inbound.length || config.error || closed(config.path) || shutModules()) throw new InboundUnreadableError("The list of Inbound sources can't be read in full.");
    return null;
  }
  const failed = new InboundUnreadableError(`${declared.label} can't be read.`);
  let result;
  try {
    result = (await withDeadline("Inbound source", buildPackSources([source]), SOURCE_WAIT_MS)).sources[source];
  } catch (error) {
    log.warn("the item's source can't be read", { source, error: (error as Error).message });
    throw failed;
  }
  const row = collapseDuplicateRows(result?.rows ?? []).find((r) => r.key === key);
  if (row) return { row, label: declared.label };
  if (result?.error) throw failed;
  // A cache in a folder that may not be opened reads as "no cache yet": tell the two apart.
  if (declared.reader === "rows-file" && !result?.cached && closed(path.join(CACHE_ROOT, declared.cache ?? ""))) throw failed;
  return null;
}

export async function POST(req: Request): Promise<NextResponse> {
  if (!sameOriginBrowserRequest(req)) return answer({ error: "Only the dashboard's own page makes a task from an Inbound item.", code: "browser-only" }, 403);
  let body: { id?: unknown; title?: unknown; project?: unknown };
  try {
    body = (await req.json()) ?? {};
  } catch {
    return answer({ error: "body must be JSON" }, 400);
  }
  const named = parseInboundItemId(body.id);
  if (!named) return answer({ error: 'id must be a row\'s id, "<source>:<key>"' }, 400);
  const { source, key } = named;
  const given = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
  if ([body.title, body.project].some((v) => v != null && typeof v !== "string")) return answer({ error: "title and project must be text" }, 400);
  try {
    const item = await itemOf(source, key);
    if (!item) return notLoaded();
    const result = promoteItem({ source, key, ...item, title: given(body.title), project: given(body.project) });
    if (result.created) {
      invalidateLinkCache(); // a new wiki-link target
      log.info("task made from an item", { source, id: result.task.id });
    }
    return answer(result, result.created ? 201 : 200);
  } catch (error) {
    if (error instanceof StoreBusyError) return answer({ error: error.message, reason: "busy" }, 409);
    if (error instanceof InboundUnreadableError) return answer({ error: error.message, reason: "unreadable" }, 409);
    if (error instanceof TaskValidationError) return answer({ error: error.message, issues: error.issues }, 400);
    // Never the message: it names the task's file, and so the item's title.
    log.error("promote failed", { source, code: (error as NodeJS.ErrnoException).code ?? (error as Error).name });
    return answer({ error: "The task couldn't be made. The dashboard's log says why." }, 500);
  }
}
