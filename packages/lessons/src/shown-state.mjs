// A decision applies to the item as it was shown (docs/lessons.md, "A decision applies to
// what was shown").
//
// A page that lists a candidate or an idea takes `shownDigest` of the stored item and sends it
// back with the decision (`expected`). The queue functions compare it with the stored item
// again, inside the lock of the write; when it differs they throw a ShownStateError and
// nothing is written. Without `expected` they work as before.
import crypto from "node:crypto";
import { splitFrontmatter, readData } from "../../core-lib/src/frontmatter.mjs";

const sorted = (v) => Array.isArray(v) ? v.map(sorted) : v && typeof v === "object"
  ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v;

/** What an item puts into effect, per kind, as stored: nothing is shortened or cleaned. */
const PARTS = {
  // `suggestion` and `evidence` are left out: no decision writes them, and an intake may add to them.
  candidate: (i) => ({ cid: i.cid, source: i.source, draft: i.draft, why: i.why, supersededBy: i.supersededBy }),
  proposal: (i) => ({ cid: i.cid, source: i.source, draft: i.draft, mentions: i.mentions, supersededBy: i.supersededBy }),
  // The idea another one is merged into: also whether it is still open.
  "proposal-target": (i) => ({ ...PARTS.proposal(i), status: i.status }),
  // An idea that became an issue or a task and isn't marked as built yet: also which one it became.
  "sent-proposal": (i) => ({ ...PARTS.proposal(i), status: i.status, ref: i.outcome?.ref }),
  // The lesson a candidate is merged into: the text of its file, without the two fields a merge writes.
  "lesson-target": (text) => {
    try {
      const parts = splitFrontmatter(text);
      const { sources: _sources, last_verified: _verified, ...fields } = readData(parts);
      return { fields, body: parts.body };
    } catch {
      return { text }; // no frontmatter, or it doesn't parse: a merge refuses it
    }
  },
};

/** SHA-256 of everything a decision on this item puts into effect. The one digest for the list and the check. */
export const shownDigest = (kind, stored) =>
  crypto.createHash("sha256").update(JSON.stringify([kind, sorted(JSON.parse(JSON.stringify(PARTS[kind](stored))))])).digest("hex");

/** The stored item isn't what the owner saw. `reason`: "changed", or "decided" with `at` (null when no time is kept). */
export class ShownStateError extends Error {
  constructor(reason, message, at = null) {
    super(message);
    this.name = "ShownStateError";
    this.reason = reason;
    this.at = typeof at === "string" && Number.isFinite(Date.parse(at)) ? new Date(at).toISOString() : null;
  }
}

const NOUN = { candidate: "lesson candidate", proposal: "idea", "sent-proposal": "idea" };
/** Where it isn't decided yet. A sent idea that waits again is another item than the one that was shown, and not a decided one. */
const OPEN = { candidate: ["pending", "deferred", "expired"], proposal: ["pending"], "sent-proposal": ["issue", "task", "pending"] };

/**
 * Throws unless `item`, as stored now, is what `expected` was taken from and still open.
 * Decided wins over changed. Without `expected` nothing is checked. Call it in the lock of
 * the write that follows.
 */
export function assertShown(kind, item, expected) {
  if (expected === undefined) return;
  const noun = NOUN[kind];
  if (!item) throw new ShownStateError("changed", `This ${noun} isn't in the list any more. Nothing was done.`);
  if (!OPEN[kind].includes(item.status)) throw new ShownStateError("decided", `This ${noun} was already decided (${item.status}). Nothing was done.`, item.decidedAt ?? item.decided);
  if (item.status === "expired") throw new ShownStateError("changed", `This ${noun} expired since it was shown. Nothing was done.`);
  if (shownDigest(kind, item) !== expected) throw new ShownStateError("changed", `This ${noun} changed since it was shown. Look at it again; nothing was done.`);
}

/** The same for what it is merged into: `stored` is the idea, or the text of the lesson's file. */
export function assertTarget(kind, stored, expected) {
  if (expected === undefined || (stored != null && shownDigest(kind, stored) === expected)) return;
  throw new ShownStateError("changed", `The ${kind === "lesson-target" ? "lesson" : "idea"} to merge into changed since it was shown. Look at it again; nothing was done.`);
}
