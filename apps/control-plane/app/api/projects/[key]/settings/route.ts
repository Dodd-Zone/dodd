// GET /api/projects/:key/settings: the project's one settings form, for a project with a project.yaml and for one
// that is only in the task settings (lib/project-settings-form.ts). PUT { ifRevision, patch?, logo? } saves it as one
// result and answers with the new form and `warnings`. 404 unknown key, 409 `reason: "changed"`, 422 `issues`,
// 503 while another writer holds the project files. PATCH { revision, repo, add or remove } sets where a project with a
// project.yaml lies on this computer (lib/data/project-folder.ts) and answers with the form. Only the dashboard page's
// own request may write.

import { NextResponse } from "next/server";
import { readFolderChange, setProjectFolder } from "@/lib/data/project-folder";
import { loadProjectSettings, saveProjectSettings } from "@/lib/data/project-settings-form";
import { sameOriginBrowserRequest } from "@/lib/dashboard-request";
import { makeLogger } from "@/lib/logger";
import { ProjectSettingsError } from "@/lib/project-settings-form";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };
const log = makeLogger("projects");
/** A 256 KiB logo as base64 and every text field at its limit fit well inside. */
const MAX_BODY = 512 * 1024;

type Context = { params: Promise<{ key: string }> };
const answer = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });

function failed(error: unknown, key: string, what: string) {
  if (error instanceof ProjectSettingsError) {
    return answer({ error: error.message, ...(error.reason ? { reason: error.reason } : {}), ...(error.issues ? { issues: error.issues } : {}) }, error.status);
  }
  log.error(`project settings ${what} failed`, { key, error: (error as Error).message });
  return answer({ error: `The project settings could not be ${what}; see the dashboard log.` }, 500);
}

export async function GET(_req: Request, { params }: Context) {
  const { key } = await params;
  try {
    const form = loadProjectSettings(key);
    return form ? answer(form) : answer({ error: `No project ${key}.` }, 404);
  } catch (error) {
    return failed(error, key, "read");
  }
}

/** The body as text, or null when it is larger than a save can be. */
async function readCapped(req: Request): Promise<string | null> {
  const parts: Uint8Array[] = [];
  let size = 0;
  const reader = req.body?.getReader();
  for (let chunk = await reader?.read(); chunk && !chunk.done; chunk = await reader!.read()) {
    size += chunk.value.byteLength;
    if (size > MAX_BODY) {
      await reader!.cancel();
      return null;
    }
    parts.push(chunk.value);
  }
  return Buffer.concat(parts).toString("utf8");
}

export async function PUT(req: Request, { params }: Context) {
  if (!sameOriginBrowserRequest(req)) return answer({ error: "Project settings are saved from the dashboard's own page.", code: "browser-only" }, 403);
  const { key } = await params;
  const text = await readCapped(req);
  if (text === null) return answer({ error: "The request is too large.", issues: [{ field: "(body)", message: "the request is larger than a save can be (a logo may be 256 KB)" }] }, 422);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return answer({ error: "The body must be JSON." }, 400);
  }
  try {
    const saved = saveProjectSettings(key, body);
    log.info("project settings saved", { key, kind: saved.kind });
    return answer(saved);
  } catch (error) {
    return failed(error, key, "saved");
  }
}

export async function PATCH(req: Request, { params }: Context) {
  if (!sameOriginBrowserRequest(req)) return answer({ error: "A project's folder is set on the dashboard's own page.", code: "browser-only" }, 403);
  const { key } = await params;
  const text = await readCapped(req);
  let body: unknown;
  try {
    body = JSON.parse(text ?? "");
  } catch {
    return answer({ error: "The body must be JSON." }, 400);
  }
  try {
    setProjectFolder(key, readFolderChange(body));
    log.info("project folder saved", { key });
    return answer(loadProjectSettings(key));
  } catch (error) {
    return failed(error, key, "saved");
  }
}
