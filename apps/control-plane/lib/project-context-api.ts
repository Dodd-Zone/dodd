// Thin HTTP adapter: the MCP and web surfaces share the same context service.
import { createProjectContextService, ProjectContextError, projectReadSignals } from "@dodd/project-context";
import { z } from "zod";

export function projectContextResponse(url: URL, workspaceRoot: string): { status: number; body: unknown } {
  const parameters = url.searchParams;
  const linkedProjects = parameters.getAll("linkedProject");
  const selection = z.object(projectReadSignals).safeParse({ project: parameters.get("project") ?? undefined,
    taskId: parameters.get("taskId") ?? undefined, localPath: parameters.get("localPath") ?? undefined, linkedProjects });
  if (!selection.success || (!selection.data.project && !selection.data.taskId && !selection.data.localPath && !linkedProjects.length)) {
    return { status: 400, body: { code: "invalid_request", error: "Supply a valid project, linked project, task ID or known local path." } };
  }
  const signals = selection.data;
  const action = parameters.get("action") ?? "get";
  try {
    const service = createProjectContextService({ workspaceRoot });
    const integer = (name: string): number | undefined => {
      const raw = parameters.get(name);
      if (raw === null) return undefined;
      if (!/^\d+$/.test(raw)) throw new Error(`invalid ${name}`);
      const value = Number(raw);
      if (!Number.isSafeInteger(value) || (name !== "offset" && value < 1)) throw new Error(`invalid ${name}`);
      return value;
    };
    const maxChars = integer("maxChars");
    if (maxChars !== undefined && maxChars > 16_000) return { status: 400, body: { code: "invalid_request", error: "maxChars exceeds 16000" } };
    const word = parameters.get("word");
    if (word !== null && word !== "0" && word !== "1") return { status: 400, body: { code: "invalid_request", error: "word must be 0 or 1" } };
    const wholeWord = word === "1";
    let body: unknown;
    switch (action) {
      case "get": body = service.get(signals); break;
      case "relationships": body = service.relationships(signals); break;
      case "context": body = service.context({ ...signals, query: parameters.get("q") ?? undefined, maxChars, wholeWord }); break;
      case "search": {
        const query = parameters.get("q")?.trim();
        if (!query) return { status: 400, body: { code: "invalid_request", error: "q is required for search" } };
        const limit = integer("limit");
        if (limit !== undefined && limit > 50) return { status: 400, body: { code: "invalid_request", error: "limit exceeds 50" } };
        body = service.search({ ...signals, query, limit, maxChars, wholeWord }); break;
      }
      case "read": {
        const sourceId = parameters.get("sourceId");
        if (!sourceId) return { status: 400, body: { code: "invalid_request", error: "sourceId is required for read" } };
        const ifDigest = parameters.get("ifDigest") ?? undefined;
        if (ifDigest !== undefined && !/^[a-f0-9]{64}$/.test(ifDigest)) return { status: 400, body: { code: "invalid_request", error: "ifDigest must be a SHA-256 digest" } };
        body = service.read({ ...signals, sourceId, maxChars, offset: integer("offset"), ifDigest }); break;
      }
      default: return { status: 400, body: { code: "invalid_request", error: "unknown action" } };
    }
    return { status: 200, body };
  } catch (error) {
    if (error instanceof ProjectContextError) return { status: error.code === "source_changed" ? 409 : 400, body: { code: error.code, error: error.message, details: error.details } };
    if (error instanceof Error && /^invalid (maxChars|offset|limit)$/.test(error.message)) return { status: 400, body: { code: "invalid_request", error: error.message } };
    return { status: 500, body: { code: "internal_error", error: "Project context could not be read" } };
  }
}
