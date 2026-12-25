// Working and approved versions of one group, shared by approval and delivery.
import { CHECK_LABEL, LIMITS, captureFolder, commandBytes, groupDigest, putObject, readObject, readRequests, skillFolder } from "./store.mjs";
import { viewFolder } from "./views.mjs";
import { capturePage, isPage } from "./pages.mjs";

/** The folder a file group's working copy lives in (a page's script: the folder of its project), or null for a kind this core cannot scan. */
export function groupFolder(ws, key) {
  return key.startsWith("skill:") ? skillFolder(ws, key) : key.startsWith("view:") ? viewFolder(ws, key) : null;
}

/** A check group from a command list: { kind, key, digest, bytes, commands, problem }. */
export function checkGroup(key, commands) {
  const ok = Array.isArray(commands) && commands.length <= LIMITS.commands &&
    commands.every((c) => c && typeof c === "object" && typeof c.label === "string" && CHECK_LABEL.test(c.label) && typeof c.command === "string" && c.command.length <= LIMITS.commandChars);
  const list = ok ? commands.map((c) => ({ label: c.label, command: c.command })) : [];
  return { kind: "check", key, commands: list, bytes: commandBytes(list), digest: ok ? groupDigest({ kind: "check", key, commands: list }) : null, problem: ok ? null : "bad-command" };
}

/**
 * The working (proposed) version of a group: a captured folder, an observed check, or null
 * when it is gone. A folder with no member (empty, or only skipped files) counts as gone:
 * an approved revision with no member is a removal, so approving it would never settle.
 */
export function workingGroup(ws, key, requests = readRequests(ws), capture = {}) {
  if (key.startsWith("check:")) {
    const seen = requests.checks[key];
    return seen ? checkGroup(key, seen.commands) : null;
  }
  if (isPage(key)) return capturePage(ws, key);
  const dir = groupFolder(ws, key);
  const g = dir ? captureFolder(key.split(":")[0], key, dir, capture) : null;
  return g && !g.problem && !g.members.length ? null : g;
}

/** An approved revision with no members (or no commands) records a removal: nothing is in effect. */
export const isTombstone = (rev) => (Array.isArray(rev.commands) ? rev.commands.length === 0 : rev.members.length === 0);
/** The digest a page compares against: null when nothing is approved (absent, or a removal). */
export const effectiveDigest = (entry) => (entry && !isTombstone(entry) ? entry.digest : null);

const findWorking = (working, m) => working?.members?.find((x) => x.path === m.path && x.sha256 === m.sha256 && x.buf);

/** Why an approved revision cannot be used ("digest" or "object"), or null. A lost object is fine when the working member still has its hash. */
export function revisionDamage(ws, key, kind, rev, working = null) {
  const digest = kind === "check" ? groupDigest({ kind, key, commands: rev.commands }) : groupDigest({ kind, key, members: rev.members });
  if (digest !== rev.digest) return "digest";
  if (kind === "check") return null;
  return rev.members.every((m) => readObject(ws, m.sha256) || findWorking(working, m)) ? null : "object";
}

/** Rewrite lost objects from working members whose hash proves the bytes. Writers only, under the lock. */
export function repairObjects(ws, rev, working) {
  for (const m of rev.members ?? []) {
    if (readObject(ws, m.sha256)) continue;
    const w = findWorking(working, m);
    if (w) putObject(ws, m.sha256, w.buf);
  }
}
