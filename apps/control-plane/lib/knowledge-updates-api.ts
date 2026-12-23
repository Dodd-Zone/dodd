import { z } from "zod";
import { createProjectContextService, ProjectContextError, projectWriteSignals } from "@dodd/project-context";
import { CHANGED, decidedAt, type Refusal } from "./review-refusal";

const project = z.string().trim().min(1).max(200);
const id = z.guid();
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const Input = z.discriminatedUnion("action", [
  z.object({ action: z.literal("get"), project, proposalId: id }).strict(),
  z.object({ action: z.literal("list"), project, limit: z.number().int().min(1).max(200).optional() }).strict(),
  z.object({ action: z.literal("restore"), project, ...projectWriteSignals, proposalId: id, expectedDigest: digest, reason: z.string().trim().min(1).max(2000) }).strict(),
  z.object({ action: z.literal("propose-related-restore"), project, ...projectWriteSignals, proposalId: id, expectedDigest: digest, reason: z.string().trim().min(1).max(2000) }).strict(),
  z.object({ action: z.literal("propose"), project, ...projectWriteSignals, sourceId: z.string().min(1).max(80), expectedDigest: digest, text: z.string().max(1_048_576), reason: z.string().trim().min(1).max(2000) }).strict(),
  z.object({ action: z.literal("propose-related"), project, ...projectWriteSignals, files: z.array(z.object({ sourceId: z.string().min(1).max(80), expectedDigest: digest, text: z.string().max(1_048_576) }).strict()).min(2).max(20), reason: z.string().trim().min(1).max(2000) }).strict(),
  z.object({ action: z.literal("reconcile"), project, ...projectWriteSignals, proposalId: id }).strict(),
  z.object({ action: z.literal("apply"), project, ...projectWriteSignals, proposalId: id, reviewedDigest: digest, confirmed: z.literal(true) }).strict(),
]);
/**
 * One dispatcher for the knowledge-update HTTP actions. Applying is the user's click on
 * the dashboard review page: `ownerClick` is true only when the route saw a same-origin
 * browser request from a trusted host (sameOriginBrowserRequest, as for lesson
 * approval). Anything else (curl, an agent's fetch, a script) gets 403 browser-only and
 * nothing is written. Proposing, reading and reconciling need no click.
 */
export function knowledgeUpdateResponse(input: unknown, workspaceRoot: string, options: { ownerClick?: boolean } = {}): { status: number; body: unknown } {
  const parsed = Input.safeParse(input);
  if (!parsed.success) return { status: 400, body: { code: "input_invalid", error: "Invalid update request. Review the proposal before explicitly confirming application." } };
  if (parsed.data.action === "apply" && options.ownerClick !== true) return { status: 403, body: { code: "browser-only", error: "Applying a knowledge update needs the user's click on the dashboard review page (/review/updates). Agents propose; the user applies." } };
  try {
    const service = createProjectContextService({ workspaceRoot }), args = parsed.data;
    const body = args.action === "list" ? service.listUpdates(args) : args.action === "get" ? service.getUpdate(args) : args.action === "propose" ? service.proposeUpdate(args) : args.action === "propose-related" ? service.proposeRelatedUpdate(args) : args.action === "reconcile" ? service.reconcileUpdate(args) : args.action === "propose-related-restore" ? service.proposeRelatedRestore(args) : args.action === "restore" ? service.proposeRestore(args) : service.applyUpdate(args);
    return { status: 200, body };
  } catch (error) {
    if (error instanceof ProjectContextError) return { status: ["update_conflict", "update_busy", "project_conflict"].includes(error.code) ? 409 : 400, body: { code: error.code, error: error.message, ...(error.code === "project_conflict" ? { details: error.details } : {}), ...(error.code === "update_conflict" ? refusal(parsed.data, workspaceRoot) : {}) } };
    return { status: 500, body: { code: "internal_error", error: "The knowledge update could not be completed. Review its state before retrying." } };
  }
}

/** Why a decision on a proposal was refused, as every Review action says it (lib/review-refusal.ts). */
function refusal(args: z.infer<typeof Input>, workspaceRoot: string): Refusal | object {
  if (args.action !== "apply" && args.action !== "reconcile") return {};
  try {
    const u = createProjectContextService({ workspaceRoot }).getUpdate(args);
    if (!("files" in u)) return u.status === "applied" ? decidedAt(u.appliedAt) : CHANGED;
    // Interrupted: some of its files may be written, and the message says what to do.
    if (u.receipt?.status === "intent") return {};
    return u.receipt ? decidedAt(u.receipt.appliedAt) : CHANGED;
  } catch {
    return CHANGED; // it can't be read any more
  }
}
