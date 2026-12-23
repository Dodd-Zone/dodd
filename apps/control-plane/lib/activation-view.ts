// What /review/activation says and sends, as plain functions (no React), so
// scripts/activation-page.selftest.ts pins it. The page itself is in app/review/activation/.
// Words are never colour alone: each state has a word and a glyph.

import type { PendingGroup, PendingState, Receipt } from "@dodd/activation";
import type { ReviewRole } from "@/lib/review-state";

export const STATE_WORD: Record<PendingState, { word: string; glyph: string; role: ReviewRole; note: string }> = {
  new: { word: "New", glyph: "○", role: "info", note: "Not delivered until you approve it." },
  change: { word: "Changed", glyph: "○", role: "info", note: "Dodd keeps delivering the approved revision until you approve this change." },
  removal: { word: "Removed", glyph: "○", role: "info", note: "The approved copy stays in effect until you approve the removal." },
  invalid: { word: "Cannot be approved", glyph: "▲", role: "warn", note: "It cannot be shown in full, so it cannot be approved. The approved revision, if any, stays in effect." },
  damaged: { word: "Approval record damaged", glyph: "▲", role: "warn", note: "Nothing of this group is delivered until you approve it again." },
  restore: { word: "Restore requested", glyph: "○", role: "info", note: "Someone asked to return to an earlier approved revision. It changes nothing until you approve it." },
};

export const PROBLEM_WORD: Record<string, string> = {
  "linked-member": "a file is only a link to another place",
  "binary-member": "a file isn't text",
  "member-too-large": "a file is over 64 KiB",
  "too-many": "more than 50 files",
  "too-large": "over 512 KiB in total",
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

/** The `?group=` address of one row. A group can wait twice (a change and a restore request), so the state is part of it. */
/** A row's own id: a group can wait twice (its working files changed, and a restore of it was requested), so the state is part of it. Group keys never hold "|". */
export const rowId = (g: Pick<PendingGroup, "group" | "state">) => `${g.group}|${g.state}`;
/** The row an address means: ?group=<key>|<state>, or an older ?group=<key>&state=<state>, or a group alone (its first row).
 *  A stale state (a change that now waits as new) still finds the group. null when nothing of the group waits. */
export function pickRow<T extends Pick<PendingGroup, "group" | "state">>(pending: T[], group: string | undefined, state: string | undefined): T | null {
  if (!group) return null;
  const [key, inKey] = group.split("|");
  const want = state ?? inKey;
  return pending.find((g) => g.group === key && g.state === want) ?? pending.find((g) => g.group === key) ?? null;
}
export const rowHref = (g: Pick<PendingGroup, "group" | "state">) => `/review/activation?${new URLSearchParams({ group: rowId(g) })}`;

/** How many files (or commands) the owner must look at in this row. */
export function reviewCount(g: PendingGroup): number {
  if (g.kind === "check") return Math.max(g.commands?.approved.length ?? 0, g.commands?.current.length ?? 0);
  return (g.members ?? []).filter((m) => m.change !== "same").length;
}

export function summaryLine(g: PendingGroup): string {
  if (g.state === "invalid") return PROBLEM_WORD[g.current?.problem ?? ""] ?? g.current?.problem ?? "cannot be read";
  if (g.kind === "check") return `${g.commands?.current.length ?? 0} command${g.commands?.current.length === 1 ? "" : "s"}`;
  const m = g.members ?? [];
  const n = (c: string) => m.filter((x) => x.change === c).length;
  const parts = [["added", n("added")], ["changed", n("changed")], ["removed", n("removed")]].filter(([, c]) => c).map(([w, c]) => `${c} ${w}`);
  return parts.length ? `${m.length} file${m.length === 1 ? "" : "s"}: ${parts.join(", ")}` : `${m.length} file${m.length === 1 ? "" : "s"}`;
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

/** What the page says for an error answer of /api/activation. */
export function errorMessage(code: string | undefined, fallback: string): string {
  switch (code) {
    case "stale": return "It changed since this page was loaded. Nothing was approved; the page shows it again with the new digests.";
    case "paused": return "Activation is paused until the current set is approved. Nothing was approved.";
    case "exists": return "There is already an approval state. Reload the page.";
    case "unavailable": return "That revision is no longer available. Nothing was approved.";
    case "invalid": return `${fallback} Nothing was approved.`;
    case "busy": return "Another approval is running. Wait a moment and try again.";
    case "browser-only": return "Approving works only from this page in the dashboard.";
    default: return fallback || "The approval could not be confirmed. Reload the page to see its state.";
  }
}

export const shortDigest = (d: string | null | undefined) => (d ? d.slice(0, 12) : "none");

/** One receipt as a line of History: "skill agents/metron: revision 3 approved". */
export function receiptTitle(r: Pick<Receipt, "group" | "action" | "to">): string {
  const verb = r.to === null ? "removal approved" : r.action === "restore" ? `restored as revision ${r.to.revision}` : `revision ${r.to.revision} approved`;
  return `${r.group.replace(":", " ")}: ${verb}`;
}

// ---- what a reader could be misled by in a diff

/** Format and bidirectional control characters, and C0 controls other than tab and line breaks: invisible or reordering in a browser. */
const HIDDEN = /[\p{Cf}\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/gu;

/** The text with each hidden character written out as ⟦U+202E⟧, and the distinct code points found. The same on both sides of a diff, so lines still match. */
export function markHidden(text: string): { text: string; found: string[] } {
  const found = new Set<string>();
  const out = text.replace(HIDDEN, (c) => {
    const cp = `U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`;
    found.add(cp);
    return `⟦${cp}⟧`;
  });
  return { text: out, found: [...found] };
}

/** True when two texts differ only in line endings or in the final newline: the digests differ, the line diff is empty. */
export function lineEndingsOnly(before: string, after: string): boolean {
  const norm = (s: string) => s.replace(/\r\n?/g, "\n").replace(/\n+$/, "");
  return before !== after && norm(before) === norm(after);
}

/** Which commands of a check were added or removed between the approved list and the other one (by label and command). */
type Cmd = { label: string; command: string };

/** What a check's change does to its command list, counted with repeats (a list, not a set), for the summary that leads the
 *  inspector: a command whose label stays but whose command changed; added and removed commands; a repeat of a command that
 *  was already there, or one repeat fewer; and whether the commands both lists share now run in another order. */
export function commandSummary(approved: Cmd[], current: Cmd[]) {
  const k = (x: Cmd) => `${x.label}\u0000${x.command}`;
  // Pair equal commands occurrence by occurrence; what is left over on either side is added or removed.
  const leftover = (from: Cmd[], against: Cmd[]) => {
    const pool = new Map<string, number>();
    for (const x of against) pool.set(k(x), (pool.get(k(x)) ?? 0) + 1);
    const kept: string[] = [];
    const rest: Cmd[] = [];
    for (const x of from) {
      const n = pool.get(k(x)) ?? 0;
      if (n) { pool.set(k(x), n - 1); kept.push(k(x)); } else rest.push(x);
    }
    return { kept, rest };
  };
  const cur = leftover(current, approved);
  const app = leftover(approved, current);
  let added = cur.rest;
  let removed = app.rest;
  const changed: { from: Cmd; to: Cmd }[] = [];
  for (const to of cur.rest) {
    const from = removed.find((r) => r.label === to.label);
    if (!from || added.some((a) => a !== to && a.label === to.label)) continue;
    changed.push({ from, to });
    removed = removed.filter((r) => r !== from);
    added = added.filter((a) => a !== to);
  }
  const before = new Set(approved.map(k));
  const after = new Set(current.map(k));
  return {
    changed,
    added: added.filter((x) => !before.has(k(x))),
    repeated: added.filter((x) => before.has(k(x))),
    removed: removed.filter((x) => !after.has(k(x))),
    unrepeated: removed.filter((x) => after.has(k(x))),
    reordered: app.kept.join("\n") !== cur.kept.join("\n"),
  };
}

export function commandChanges(approved: { label: string; command: string }[], current: { label: string; command: string }[]) {
  const key = (c: { label: string; command: string }) => `${c.label}\u0000${c.command}`;
  const a = new Set(approved.map(key));
  const c = new Set(current.map(key));
  return { removed: new Set([...a].filter((k) => !c.has(k))), added: new Set([...c].filter((k) => !a.has(k))), key };
}
