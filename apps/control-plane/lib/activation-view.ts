// What Review says and sends about a skill, a check or an app that waits for approval, as plain functions (no React).
// Pinned by scripts/review-queue.selftest.ts and scripts/review-old-addresses.selftest.ts.

import type { PendingGroup, PendingState } from "@dodd/activation";
import type { ReviewRole } from "@/lib/review-state";

export const STATE_WORD: Record<PendingState, { word: string; role: ReviewRole }> = {
  new: { word: "New", role: "info" },
  change: { word: "Changed", role: "info" },
  removal: { word: "Removed", role: "info" },
  invalid: { word: "Cannot be approved", role: "warn" },
  damaged: { word: "Approval record damaged", role: "warn" },
  restore: { word: "Restore requested", role: "info" },
};

export const PROBLEM_WORD: Record<string, string> = {
  "linked-member": "a file is only a link to another place",
  "binary-member": "a file isn't text",
  "member-too-large": "a file is over 64 KB",
  "too-many": "more than 50 files",
  "too-large": "over 512 KB in total",
  "case-collision": "two file names differ only in upper and lower case",
  "bad-path": "a path is not allowed",
  "bad-command": "a command is not valid",
  changing: "it was changing while it was read",
  alias: "it is a second link to another skill",
  "outside-root": "it is a link that leads out of its folder",
};

export const KIND_WORD = { skill: "Skill", check: "Check", view: "App" } as const;

/** The text of a group's key: `skill:agents/metron` is "agents/metron". */
export const groupName = (key: string) => key.slice(key.indexOf(":") + 1);

/** The row an old address means (app/review/activation/route.ts). A group can wait twice, its working files changed and a restore
 *  of it requested, so the address names the state too: ?group=<key>|<state>, or an older ?group=<key>&state=<state>, or a group
 *  alone (its first row). Group keys never hold "|".
 *  A stale state (a change that now waits as new) still finds the group. null when nothing of the group waits. */
export function pickRow<T extends Pick<PendingGroup, "group" | "state">>(pending: T[], group: string | undefined, state: string | undefined): T | null {
  if (!group) return null;
  const [key, inKey] = group.split("|");
  const want = state ?? inKey;
  return pending.find((g) => g.group === key && g.state === want) ?? pending.find((g) => g.group === key) ?? null;
}

export interface Approval {
  action: "approve" | "approve-restore";
  label: string;
  /** The sentence beside the button: what it does. */
  effect: string;
  body: Record<string, unknown>;
  /** Why the button cannot be used at all, or null. */
  blocked: string | null;
}

const STOPS: Record<PendingGroup["kind"], string> = { skill: "Agents no longer get this skill.", check: "These commands no longer run when an agent finishes its work.", view: "The dashboard no longer shows this app." };
/** The request the button sends. Both digests are the ones the page showed: the route refuses anything else (stale). */
export function approvalOf(g: PendingGroup): Approval {
  const approvedDigest = g.approved?.effectiveDigest ?? null;
  if (g.state === "restore") {
    const r = g.restore;
    const blocked = !r?.available || !r.targetDigest ? "That revision is no longer available, so it cannot be restored." : null;
    return {
      action: "approve-restore", label: "Approve restore",
      effect: "Makes a new revision with the files of the earlier one and delivers it. Your working files are not touched.",
      body: { action: "approve-restore", group: g.group, toRevision: r?.toRevision, expectedApprovedDigest: approvedDigest, expectedTargetDigest: r?.targetDigest ?? null, confirmed: true },
      blocked,
    };
  }
  const gone = g.current === null;
  const label = g.state === "removal" || (g.state === "damaged" && gone) ? "Approve removal" : "Approve revision";
  const blocked = g.state === "invalid" ? `${PROBLEM_WORD[g.current?.problem ?? ""] ?? "it cannot be read"}. Fix this first.` : null;
  return {
    action: "approve", label,
    effect: g.state === "removal" || (g.state === "damaged" && gone)
      ? `${STOPS[g.kind]} The files it held are not touched.`
      : g.state === "damaged" ? (g.kind === "check" ? "Replaces the damaged approval: from now on these commands run each time an agent finishes its work." : "Replaces the damaged approval with exactly the files shown here, from now on, on this machine.")
      : g.kind === "check" ? "From now on these commands run each time an agent finishes its work." : "Delivers exactly the files shown here, from now on, on this machine.",
    body: { action: "approve", group: g.group, expectedCurrentDigest: g.current?.digest ?? null, expectedApprovedDigest: approvedDigest, confirmed: true },
    blocked,
  };
}
