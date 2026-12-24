// PUT /api/projects/:key/settings/folder { revision, repo, add or remove }: where the project lies on this computer
// (lib/data/project-folder.ts). Answers with the project's settings form. Only the dashboard page's own request may
// write; 404 unknown project, 409 `reason: "changed"`, 422 `issues`, 503 while another writer holds the files.

import { NextResponse } from "next/server";
import { readFolderChange, setProjectFolder } from "@/lib/data/project-folder";
import { loadProjectSettings } from "@/lib/data/project-settings-form";
import { sameOriginBrowserRequest } from "@/lib/dashboard-request";
import { makeLogger } from "@/lib/logger";
import { ProjectSettingsError } from "@/lib/project-settings-form";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };
const log = makeLogger("projects");
const answer = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });

export async function PUT(req: Request, { params }: { params: Promise<{ key: string }> }) {
  if (!sameOriginBrowserRequest(req)) return answer({ error: "A project's folder is set on the dashboard's own page.", code: "browser-only" }, 403);
  const { key } = await params;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return answer({ error: "The body must be JSON." }, 400);
  }
  try {
    setProjectFolder(key, readFolderChange(body));
    log.info("project folder saved", { key });
    return answer(loadProjectSettings(key));
  } catch (error) {
    if (error instanceof ProjectSettingsError) {
      return answer({ error: error.message, ...(error.reason ? { reason: error.reason } : {}), ...(error.issues ? { issues: error.issues } : {}) }, error.status);
    }
    log.error("project folder could not be saved", { key, error: (error as Error).message });
    return answer({ error: "The folder could not be saved; see the dashboard log." }, 500);
  }
}
