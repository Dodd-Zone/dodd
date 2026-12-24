// The feed's line for a decision made on the Review page. No store keeps them as events, so each route that
// decides writes one, after the store's call has succeeded. A question's answer is already in the log.

import { currentLesson, readProposals, readQueue } from "@dodd/lessons";
import { recordActivity } from "@dodd/tasks";
import { KIND_WORD, groupName } from "@/lib/activation-view";
import { STATE_ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { readStoredUpdate } from "@/lib/review-reader";

export interface Decided {
  /** "<kind>:<id>", the item's address on the Review page. */
  item: string;
  outcome: "approved" | "applied" | "declined" | "rejected" | "merged" | "task" | "lesson" | "issue" | "done";
  title?: string | null;
}
type Json = Record<string, unknown>;
type Describe<C> = (body: Json, result: Json, context: C) => Decided | Decided[] | null | Promise<Decided | Decided[] | null>;

/** A route of the Review page that also records what it decided. Recording never changes its answer. */
export function recordingDecision<C>(handler: (req: Request, context: C) => Promise<Response>, decided: Describe<C>) {
  return async (req: Request, context: C): Promise<Response> => {
    const copy = req.clone();
    const res = await handler(req, context);
    if (!res.ok) return res;
    try {
      const made = await decided((await copy.json()) as Json, (await res.clone().json()) as Json, context);
      for (const d of made ? [made].flat() : []) {
        const title = (d.title || d.item).replace(/\s+/g, " ").trim().slice(0, 200);
        recordActivity(STATE_ROOT, { kind: `review.${d.outcome}`, ref: d.item, title, detail: d.outcome, href: `/review?tab=history&item=${encodeURIComponent(d.item)}` });
      }
    } catch {
      /* the decision stands; a missing line is the lesser loss */
    }
    return res;
  };
}

/** The title, or nothing when its store can't be read now: the line is written either way. */
const titled = (read: () => string | undefined) => {
  try {
    return read();
  } catch {
    return undefined;
  }
};
const pick = <T>(map: Record<string, T>, key: unknown) => (typeof key === "string" && Object.hasOwn(map, key) ? map[key] : undefined);

export const proposalDecided: Describe<unknown> = (body) => {
  const outcome = pick<Decided["outcome"]>({ issue: "issue", task: "task", lesson: "lesson", merge: "merged", reject: "rejected", done: "done" }, body.action);
  const cid = String(body.cid ?? "").trim();
  return outcome ? { item: `proposal:${cid}`, outcome, title: titled(() => readProposals(WORKSPACE_ROOT).items.find((i) => i.cid === cid)?.draft.title) } : null;
};

export const candidateDecided: Describe<unknown> = (body, result) => {
  // An accepted lesson still waits when its approval didn't go through (a script's call, a failed one).
  if (body.action === "accept" && result.approved !== true) return null;
  const outcome = pick<Decided["outcome"]>({ accept: "approved", merge: "merged", reject: "rejected" }, body.action);
  const cid = String(body.cid ?? "").trim();
  return outcome ? { item: `candidate:${cid}`, outcome, title: titled(() => readQueue(WORKSPACE_ROOT).items.find((i: { cid: string }) => i.cid === cid)?.draft.title) } : null;
};

export const lessonSetDecided: Describe<unknown> = (body) =>
  body.action === "approve-current" ? { item: "lesson:lessons-paused", outcome: "approved", title: "The current set of lessons" } : null;

export const lessonDecided: Describe<{ params: Promise<{ id: string }> }> = async (body, result, { params }) => {
  if (body.action !== "approve" || result.alreadyApproved) return null;
  const { id } = await params;
  return { item: `lesson:${id}`, outcome: "approved", title: titled(() => (currentLesson(WORKSPACE_ROOT, id).record as { title?: string } | null)?.title) };
};

export const activationDecided: Describe<unknown> = (body, result) => {
  if (body.action === "approve-current") return { item: "activation:activation-paused", outcome: "approved", title: "The current set of skills, checks and apps" };
  if ((body.action !== "approve" && body.action !== "approve-restore") || result.alreadyApproved) return null;
  const group = String(body.group ?? "");
  const word = pick<string>(KIND_WORD, group.split(":")[0]);
  return { item: `activation:${group}${body.action === "approve-restore" ? "|restore" : ""}`, outcome: "approved", title: `${word ?? ""} ${groupName(group)}` };
};

/** One line for each item that is rejected now; a refused one has none. */
export const severalRejected: Describe<unknown> = (_body, result) => (result.done as string[]).flatMap((id) => {
  const at = id.indexOf(":"), cid = id.slice(at + 1);
  return ((id.slice(0, at) === "proposal" ? proposalDecided : candidateDecided)({ action: "reject", cid }, {}, undefined) as Decided | null) ?? [];
});

export const updateDecided: Describe<unknown> = (body, result) => {
  if (body.action === "decline") {
    if (result.alreadyDeclined) return null;
    const project = String(body.project), id = String(body.id);
    return { item: `update:${project}/${id}`, outcome: "declined", title: titled(() => readStoredUpdate(WORKSPACE_ROOT, project, id).reason) ?? "Knowledge update" };
  }
  // A repeat of an applied update decides nothing; one that finishes an interrupted apply does.
  if (body.action !== "apply" || (result.alreadyApplied && !result.recovered)) return null;
  const project = String(result.project ?? body.project), id = String(result.id ?? body.proposalId);
  return { item: `update:${project}/${id}`, outcome: "applied", title: typeof result.reason === "string" ? result.reason : "Knowledge update" };
};
