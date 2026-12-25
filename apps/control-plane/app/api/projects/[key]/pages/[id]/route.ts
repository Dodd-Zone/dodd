// A project's own page that names the script that makes it (docs/project-hub.md, "Pages that Dodd renews").
// POST runs the approved script, or waits for the run that is under way: 200 with the run, { ok, why?, output, renewedAt };
// `ok: false` left the page as it was. 404 no such page, 409 `never` or `not-approved`: nothing was run.
// PUT { every, was } says when it is renewed, in .dodd/machine.yaml: 409 `reason: "changed"` when it isn't `was` any more,
// 422 when that file can't be read or changed, 503 while another writer holds it.
// Both start or change something of the owner's: only the dashboard page's own request may (403 `browser-only`).

import { NextResponse } from "next/server";
import { ProjectRegistryError } from "@dodd/core-lib/project-identity";
import { pageRenewal, PageRefused, renewPage, setPageSetting, type Every } from "@dodd/project-context/page-renew";
import { readProjectRecord } from "@dodd/project-context/project-files";
import { ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { sameOriginBrowserRequest } from "@/lib/dashboard-request";
import { makeLogger } from "@/lib/logger";
import { EVERY } from "@/lib/page-renewal";

export const dynamic = "force-dynamic";
const log = makeLogger("projects");
const answer = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
const isEvery = (v: unknown): v is Every => EVERY.some(({ value }) => value === v);
type Context = { params: Promise<{ key: string; id: string }> };

export async function POST(req: Request, { params }: Context) {
  if (!sameOriginBrowserRequest(req)) return answer({ error: "Only the project's page itself renews its pages.", code: "browser-only" }, 403);
  const { key, id } = await params;
  try {
    const run = await renewPage({ workspaceRoot: WORKSPACE_ROOT, coreRoot: ROOT, key, id });
    log.info("page renewed", { key, page: id, ok: run.ok });
    return answer(run);
  } catch (error) {
    if (error instanceof PageRefused) return answer({ error: error.message, code: error.code }, error.code === "missing" ? 404 : 409);
    log.error("page not renewed", { key, page: id, error: (error as Error).message });
    return answer({ error: "The page could not be renewed; see the dashboard log." }, 500);
  }
}

export async function PUT(req: Request, { params }: Context) {
  if (!sameOriginBrowserRequest(req)) return answer({ error: "Project settings are saved from the dashboard's own page.", code: "browser-only" }, 403);
  const { key, id } = await params;
  const { every, was } = ((await req.json().catch(() => null)) ?? {}) as { every?: unknown; was?: unknown };
  if (!isEvery(every) || !(was === null || isEvery(was))) return answer({ error: "every and was are required." }, 400);
  const read = readProjectRecord(WORKSPACE_ROOT, key);
  if (read.status !== "ok" || !pageRenewal(WORKSPACE_ROOT, read.record, id)) return answer({ error: "This page names no script that makes it." }, 404);
  try {
    setPageSetting(WORKSPACE_ROOT, key, id, every, was);
    log.info("page setting saved", { key, page: id, every });
    return answer({ every });
  } catch (error) {
    if (error instanceof ProjectRegistryError) {
      if (error.code === "conflict") return answer({ error: error.message, reason: "changed" }, 409);
      if (error.code === "busy") return answer({ error: "Something else is writing the settings. Try again." }, 503);
      return answer({ error: error.message }, 422);
    }
    log.error("page setting not saved", { key, page: id, error: (error as Error).message });
    return answer({ error: "The setting could not be saved; see the dashboard log." }, 500);
  }
}
