import "server-only";

// What /review/activation shows: the state, what waits (each member with both hashes and the diff text, read
// in one pass so the page shows exactly what its digests name), the "Approve current set" preview while there
// is no usable state, and the receipts. The same read as GET /api/activation; nothing here writes.

import { GROUP_KEY, currentSetPreview, isTombstone, listReceipts, pendingGroups, readActivation, receiptsOf, type CheckCommand, type GroupKind, type Member, type PendingGroup, type Receipt } from "@dodd/activation";
import { WORKSPACE_ROOT } from "@/lib/config";

export type CurrentSet = Omit<ReturnType<typeof currentSetPreview>, "groups">;

export interface ActivationView {
  status: "ok" | "none" | "corrupt";
  error?: string;
  baselineAt?: string;
  pending: PendingGroup[];
  held: { key: string; name: string; reason: string }[];
  preview: CurrentSet | null;
  receipts: Receipt[];
}

/** A group that has an approved revision, for the read-only inspector a History link opens (nothing waits for it, or it would be in the register). */
export interface ApprovedGroup {
  group: string;
  kind: GroupKind;
  revision: number;
  digest: string;
  approvedAt: string;
  origin: "baseline" | "approve" | "restore";
  /** An approved removal: nothing of the group is delivered. */
  removed: boolean;
  members?: Pick<Member, "path" | "bytes" | "sha256">[];
  commands?: CheckCommand[];
  history: Receipt[];
}

export function getApprovedGroup(key: string): ApprovedGroup | null {
  if (!GROUP_KEY.test(key)) return null;
  const read = readActivation(WORKSPACE_ROOT);
  const entry = read.status === "ok" ? read.state.groups[key] : undefined;
  if (!entry) return null;
  return {
    group: key, kind: entry.kind, revision: entry.revision, digest: entry.digest, approvedAt: entry.approvedAt, origin: entry.origin, removed: isTombstone(entry),
    ...(entry.members ? { members: entry.members.map(({ path, bytes, sha256 }) => ({ path, bytes, sha256 })) } : {}),
    ...(entry.commands ? { commands: entry.commands } : {}),
    history: receiptsOf(key, entry),
  };
}

export function getActivationView(): ActivationView {
  const read = readActivation(WORKSPACE_ROOT);
  const pending = pendingGroups(WORKSPACE_ROOT, { withText: true });
  let preview: CurrentSet | null = null;
  if (read.status !== "ok") {
    const { groups: _bytes, ...shown } = currentSetPreview(WORKSPACE_ROOT);
    preview = shown;
  }
  return {
    status: read.status,
    ...(read.status === "corrupt" ? { error: read.error } : {}),
    ...(read.status === "ok" ? { baselineAt: read.state.baselineAt } : {}),
    pending: pending.groups,
    held: pending.held,
    preview,
    receipts: listReceipts(WORKSPACE_ROOT),
  };
}
