// Pinned checks (docs/activation.md, "Checks"): the run Dodd starts itself (the Worktrees
// Stop hook) uses only the command list the owner approved for that project repo.
// The pack resolves the profile and calls these; the hook compares the commands it
// resolved itself, so requests.json (observations) is never authority.
import { ActivationError, GROUP_KEY, readActivation, readRequests, withLock, writeRequests } from "./store.mjs";
import { checkGroup, effectiveDigest } from "./groups.mjs";

const checkKey = (key) => {
  if (typeof key !== "string" || !key.startsWith("check:") || !GROUP_KEY.test(key)) throw new ActivationError("bad-request", `not a check key: ${key}`);
  return key;
};

/**
 * Record the command list the pack resolved, when it differs from the last one recorded,
 * so Review and the first approval can show it. No authority. Returns { recorded, state }.
 */
export function observeCheck(ws, { key, commands, now = new Date() }) {
  const g = checkGroup(checkKey(key), commands);
  if (g.problem) return { recorded: false, state: "invalid" };
  return withLock(ws, () => {
    const read = readActivation(ws);
    const approved = read.status === "ok" ? effectiveDigest(read.state.groups[key]) : null;
    const state = approved === g.digest ? "match" : approved ? "differs" : "new";
    const r = readRequests(ws);
    if (r.checks[key] && checkGroup(key, r.checks[key].commands).digest === g.digest) return { recorded: false, state };
    r.checks[key] = { commands: g.commands, observedAt: now.toISOString() };
    writeRequests(ws, r);
    return { recorded: true, state };
  });
}

/**
 * What the Stop hook may run for a project repo, from the commands it resolved:
 *   { run: true, commands, state: "match", digest }          the approved list
 *   { run: true, commands: <approved>, state: "differs", digest }   the edit waits; the approved list stays in effect
 *   { run: false, state: "new" | "paused" | "damaged" }      nothing runs
 * Read-only: it never repairs and never records.
 */
export function approvedCheck(ws, { key, commands }) {
  checkKey(key);
  const read = readActivation(ws);
  if (read.status !== "ok") return { run: false, state: "paused" };
  const entry = read.state.groups[key];
  if (!entry || !effectiveDigest(entry)) return { run: false, state: "new" };
  const approved = checkGroup(key, entry.commands);
  if (approved.digest !== entry.digest) return { run: false, state: "damaged" };
  const current = checkGroup(key, commands);
  if (current.digest === entry.digest) return { run: true, commands: approved.commands, state: "match", digest: entry.digest };
  return { run: true, commands: approved.commands, state: "differs", digest: entry.digest };
}

/**
 * Drop the observed command list of one check (a project whose profile is gone). It removes
 * only the observation in requests.json, which holds no authority: an approved revision stays
 * as it is, and the next observation of a live project records the check again.
 * Returns { forgot: boolean }.
 */
export function forgetCheck(ws, { key }) {
  checkKey(key);
  return withLock(ws, () => {
    const r = readRequests(ws);
    if (!r.checks[key]) return { forgot: false };
    delete r.checks[key];
    writeRequests(ws, r);
    return { forgot: true };
  });
}
