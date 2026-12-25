// Read-only knowledge access for an agent the user already started. Project
// selection scopes retrieval; it is not a multi-user authentication boundary.
// An agent proposes knowledge updates here, and with `apply` it puts its own correction in place in the same call: the
// old text stays in the update, and the receipt says that an agent applied it. An update that waits is the user's to
// decide on the dashboard review page (POST /api/knowledge-updates refuses any other caller), so there is no apply tool.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { createProjectContextService, ProjectContextError, MAX_SOURCE_BYTES, projectReadSignals, projectWriteSignals } from "@dodd/project-context";
import { z } from "zod";

export function registerProjectContextTools(server: McpServer, workspaceRoot: string): void {
  const service = createProjectContextService({ workspaceRoot });
  const project = z.string().trim().min(1).max(200).describe("Registered project key, name or explicit alias. No default project is assumed.");
  const maxChars = z.number().int().min(1).max(16_000).optional().describe("Maximum returned evidence characters, within the service budget.");
  const wholeWord = z.boolean().optional().describe("Match whole words only (\"dst\" finds \"DST\" but not \"midst\"). Default false: matches inside words too.");
  const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
  const result = (fn: () => unknown): CallToolResult => {
    try {
      return { content: [{ type: "text", text: JSON.stringify(fn(), null, 2) }] };
    } catch (error) {
      if (!(error instanceof ProjectContextError)) return { isError: true, content: [{ type: "text", text: JSON.stringify({ code: "internal_error", error: "Project knowledge operation could not be completed. Inspect the current update state before retrying a write." }) }] };
      return { isError: true, content: [{ type: "text", text: JSON.stringify({ error: error.message, code: error.code, details: error.details }, null, 2) }] };
    }
  };

  const apply = z.boolean().optional().describe("true: apply this correction at once, with the same checks. The old text stays in the update and can be proposed again. Leave it out for what the user should decide (how agents or the workspace work, what needs their approval), and when they asked to see it first.");
  /** The proposal, and with `apply` what became of applying it: where that fails, the answer says why and what became of it (`status`). */
  const proposed = <P extends { id: string; project: string; status: string }, A extends { project: string; apply?: boolean }>(args: A, proposal: P, reviewedDigest: string) => {
    if (args.apply !== true) return proposal;
    try {
      return { ...proposal, ...service.applyUpdate({ ...args, proposalId: proposal.id, reviewedDigest, confirmed: true, decidedBy: "agent" }), applied: true };
    } catch (error) {
      // Whatever stopped it, the caller keeps the id and learns what became of it: part of a set can be written by then.
      const known = error instanceof ProjectContextError;
      let status = proposal.status;
      try { status = service.getUpdate({ project: proposal.project, proposalId: proposal.id }).status; } catch { /* as proposed */ }
      return { ...proposal, status, applied: false, code: known ? error.code : "internal_error", error: known ? error.message : "Applying it failed. Read the update before doing anything else." };
    }
  };

  server.registerTool("project_get", {
    title: "Inspect project knowledge setup",
    description: "Resolve a project by key, name, alias, linked task ID or known local path. List scoped sources from its project folder, machine-bound roots and workspace grants. Returns candidates on conflicting signals and flags truncated discovery.",
    inputSchema: projectReadSignals, annotations,
  }, (args) => result(() => service.get(args)));

  server.registerTool("knowledge_search", {
    title: "Search a project's knowledge",
    description: "Search project-owned, explicitly shared and permitted global sources. Results carry evidence excerpts and source digests.",
    inputSchema: { ...projectReadSignals, query: z.string().trim().min(1).max(500), limit: z.number().int().min(1).max(50).optional(), maxChars, wholeWord }, annotations,
  }, (args) => result(() => service.search(args)));

  server.registerTool("knowledge_read", {
    title: "Read declared project evidence",
    description: "Read a permitted source by its ID from project_get or knowledge_search. Pass the prior digest as ifDigest with nextOffset to continue on that revision. Every page checks current access.",
    inputSchema: { ...projectReadSignals, sourceId: z.string().min(1).max(80), maxChars, offset: z.number().int().min(0).max(MAX_SOURCE_BYTES).optional(),
      ifDigest: z.string().regex(/^[a-f0-9]{64}$/).optional() }, annotations,
  }, (args) => result(() => service.read(args)));

  server.registerTool("project_context", {
    title: "Assemble relevant project context",
    description: "Build bounded context for the active conversation from a project's explicit sources, optionally focused on a query. Without a query, the project's primary sources come first and global profiles are left out unless primary; with a query, global profiles are searched too. Source text is evidence; clarify a reminder with the user before treating it as a specification. No task execution or dispatch.",
    inputSchema: { ...projectReadSignals, query: z.string().trim().min(1).max(500).optional(), maxChars, wholeWord }, annotations,
  }, (args) => result(() => service.context(args)));

  server.registerTool("project_relationships", {
    title: "Inspect declared project relationships",
    description: "List declared relationships to help decide whether related evidence is relevant. A relationship does not grant access, modify another project, or launch work.",
    inputSchema: projectReadSignals, annotations,
  }, (args) => result(() => service.relationships(args)));

  server.registerTool("knowledge_propose_update", {
    title: "Propose a project knowledge update",
    description: "Persist a proposal with a before image; the source itself changes only with `apply: true`. Use the current source digest from knowledge_read. Works on sources the project owns or that are shared with it; a shared source's proposal lists every project the change reaches (projects). The reason should cite relevant evidence. With `apply: true` a correction is applied at once; `applied` in the answer says whether it was (files with rules for agents always wait). When it wasn't, `status` says what became of it (`interrupted`: part of it may be written). Without it, or when it is refused, the update waits for the user's click on the dashboard review page: tell them the page, /review/updates?project=<key>&proposalId=<id> on their Dodd dashboard, and never open it in their browser.",
    inputSchema: { project, ...projectWriteSignals, sourceId: z.string().min(1).max(80), expectedDigest: z.string().regex(/^[a-f0-9]{64}$/), text: z.string().max(1_048_576), reason: z.string().trim().min(1).max(2000), apply },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, (args) => result(() => { const made = service.proposeUpdate(args); return proposed(args, made, made.nextDigest); }));
  server.registerTool("knowledge_propose_related_update", {
    title: "Propose a related project knowledge update",
    description: "Persist one reviewable proposal for two to twenty related files. With `apply: true` all of them are applied at once; without it no source is edited until the user approves the exact revision set with a click on the dashboard review page (both as for knowledge_propose_update).",
    inputSchema: { project, ...projectWriteSignals, files: z.array(z.object({ sourceId: z.string().min(1).max(80), expectedDigest: z.string().regex(/^[a-f0-9]{64}$/), text: z.string().max(1_048_576) }).strict()).min(2).max(20), reason: z.string().trim().min(1).max(2000), apply },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, (args) => result(() => { const made = service.proposeRelatedUpdate(args); return proposed(args, made, made.revisionSetDigest); }));
  server.registerTool("knowledge_update_get", {
    title: "Review a knowledge update",
    description: "Read the proposal diff, reason, current revision and application status for this project. Proposal history contains the recoverable before image on disk.",
    inputSchema: { project, proposalId: z.guid() }, annotations,
  }, (args) => result(() => service.getUpdate(args)));
  server.registerTool("knowledge_update_list", {
    title: "List a project's knowledge updates",
    description: "List this project's proposals, newest first, with status (proposed, conflict, interrupted, applied, declined, unavailable) and reason; a declined one has the user's reason in `declined`, and one that waits has in `changesAsked` what the user wants changed: answer that once, with a new proposal; one with a newer proposal for the same file is answered already. Use it to find a proposal to review or resume; it changes nothing.",
    inputSchema: { project, limit: z.number().int().min(1).max(200).optional() }, annotations,
  }, (args) => result(() => service.listUpdates(args)));
  server.registerTool("knowledge_propose_restore", {
    title: "Propose restoring previous knowledge",
    description: "Prepare a new reviewable proposal using a historical before image. Requires the current source digest and a reason; does not immediately restore or overwrite anything.",
    inputSchema: { project, ...projectWriteSignals, proposalId: z.guid(), expectedDigest: z.string().regex(/^[a-f0-9]{64}$/), reason: z.string().trim().min(1).max(2000) },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, (args) => result(() => service.proposeRestore(args)));
  server.registerTool("knowledge_reconcile_update", {
    title: "Reconcile an interrupted knowledge update",
    description: "Inspect and persist per-file outcomes for an interrupted related update. All files at the approved text: reconciled. All files back at their originals: the set returns to Review. Anything else remains in Needs decision.",
    inputSchema: { project, ...projectWriteSignals, proposalId: z.guid() },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  }, (args) => result(() => service.reconcileUpdate(args)));
  server.registerTool("knowledge_propose_related_restore", {
    title: "Propose restoring related project knowledge",
    description: "Prepare a new reviewable proposal that restores the files of an applied or interrupted related update that differ from their originals (a single-file proposal when only one differs). It does not overwrite anything.",
    inputSchema: { project, ...projectWriteSignals, proposalId: z.guid(), expectedDigest: z.string().regex(/^[a-f0-9]{64}$/), reason: z.string().trim().min(1).max(2000) },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, (args) => result(() => service.proposeRelatedRestore(args)));
}
