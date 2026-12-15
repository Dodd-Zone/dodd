// PUT /api/projects/:key — { patch, ifRevision }: edit a project's core metadata in its project.yaml
// (name, status, kind, purpose, aliases, branding, ui.defaultTab). Comments and every untouched line
// survive; a null removes an optional field. 200 with the new revision and `warnings` naming any project
// file that could not be read (it is never written), 404 for an unknown key, 409 `conflict` with a `reason`
// (`stale`: the file changed since ifRevision; `shadow`: an alias would shadow another project; `unreadable-identity`:
// a name or alias cannot change while a project file that cannot be read might own it), 422 `invalid` for a patch
// or result that is not valid, 503 `busy` while another writer holds the lock. An ordinary dashboard write (the
// middleware's Host and Origin guard); it approves nothing and is not offered over MCP.

import { NextResponse } from "next/server";
import { ProjectRegistryError, PROJECT_KEY, readProjectDocuments, updateProjectMetadata } from "@dodd/core-lib/project-identity";
import { WORKSPACE_ROOT } from "@/lib/config";
import { makeLogger } from "@/lib/logger";

const log = makeLogger("projects");

export async function PUT(req: Request, { params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  if (!PROJECT_KEY.test(key)) return NextResponse.json({ error: "bad project key" }, { status: 400 });
  let body: { patch?: unknown; ifRevision?: unknown };
  try {
    body = (await req.json()) ?? {};
  } catch {
    return NextResponse.json({ error: "body must be JSON" }, { status: 400 });
  }
  if (typeof body.ifRevision !== "string" || !body.ifRevision) return NextResponse.json({ error: "ifRevision is required" }, { status: 400 });
  try {
    if (!readProjectDocuments(WORKSPACE_ROOT, () => {}).canonical.some(({ manifest }) => manifest.key === key)) {
      return NextResponse.json({ error: `no project ${key}` }, { status: 404 });
    }
    const record = updateProjectMetadata(WORKSPACE_ROOT, key, body.patch ?? {}, body.ifRevision);
    log.info("project metadata updated", { key });
    const { warnings, ...saved } = record;
    return NextResponse.json({ key, revision: saved.revision, manifest: saved.manifest, warnings });
  } catch (e) {
    if (e instanceof ProjectRegistryError) {
      // A held lock is not a conflict: the same request can be sent again.
      const status = e.code === "invalid" ? 422 : e.code === "busy" ? 503 : 409;
      return NextResponse.json({ error: e.message, code: e.code, ...(e.reason ? { reason: e.reason } : {}) }, { status });
    }
    log.error("project metadata update failed", { key, error: (e as Error).message });
    return NextResponse.json({ error: "could not update the project" }, { status: 500 });
  }
}
