// Owner approvals of activation groups (docs/activation.md). Only the dashboard calls
// the approve functions, on an owner click; nothing here checks who called.
//
// An approval of a group of N files is one state rename: the objects are written
// first from the bytes that were hashed, then state.json is replaced. Nothing before
// the rename changes what is in effect, and everything after it (out/ copies) is
// rebuilt from the state, so there is no intent record. Receipts are derived from
// the state's revisions (receiptsOf), so a crash cannot lose one.
import crypto from "node:crypto";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import {
  ActivationError, LIMITS, SKILL_NAME, SKILL_ROOTS, groupDigest, groupFromMembers, memberPathProblem, putObject,
  readActivation, readObject, readRequests, scanSkills, sha256, skillKey, stateFile, withLock, workspaceKey, writeRequests, writeState,
} from "./store.mjs";
import { scanViews } from "./views.mjs";
import { scanPages } from "./pages.mjs";
import { checkGroup, effectiveDigest, groupFolder, isTombstone, repairObjects, revisionDamage, workingGroup } from "./groups.mjs";
import { collectGarbageLocked, materializeLocked } from "./materialize.mjs";

const SKIP = new Set(["node_modules", ".git", "__pycache__", ".DS_Store", "Thumbs.db"]);

export const receiptId = (key, from, to) => sha256(JSON.stringify([key, from ?? null, to ?? null])).slice(0, 32);

function memberChanges(before, after) {
  const a = new Map((before ?? []).map((m) => [m.path, m.sha256]));
  const b = new Map((after ?? []).map((m) => [m.path, m.sha256]));
  return [...new Set([...a.keys(), ...b.keys()])].sort().map((p) => ({
    path: p,
    change: !a.has(p) ? "added" : !b.has(p) ? "removed" : a.get(p) === b.get(p) ? "same" : "changed",
    sha256: b.get(p) ?? a.get(p),
  }));
}

/** The receipts (dodd.activation-receipt/1) of one group, newest first, derived from its kept revisions. */
export function receiptsOf(key, entry) {
  if (!entry) return [];
  const revs = [entry, ...entry.previous];
  return revs.map((r, i) => {
    const p = revs[i + 1] ?? null;
    const ref = (x) => (x && !isTombstone({ ...x, kind: entry.kind }) ? { revision: x.revision, digest: x.digest } : null);
    return {
      schema: "dodd.activation-receipt/1", id: r.receipt, at: r.approvedAt, action: r.origin, group: key, kind: entry.kind,
      from: ref(p), to: ref(r), ...(entry.kind === "check" ? {} : { members: memberChanges(p?.members, r.members) }), via: "dashboard",
    };
  });
}

/** Every receipt in the state, newest first. */
export function listReceipts(ws) {
  const read = readActivation(ws);
  if (read.status !== "ok") return [];
  return Object.entries(read.state.groups).flatMap(([k, e]) => receiptsOf(k, e)).sort((a, b) => (a.at !== b.at ? (a.at < b.at ? 1 : -1) : a.group !== b.group ? (a.group < b.group ? -1 : 1) : (b.to?.revision ?? 0) - (a.to?.revision ?? 0)));
}

/** An observed check with an empty command list (checkGroup of a valid, empty list). */
const emptyCheck = (g) => g?.kind === "check" && !g.problem && g.commands.length === 0;

const strip = (g) => (g.kind === "check" ? g.commands : g.members.map(({ path: p, sha256: s, bytes }) => ({ path: p, sha256: s, bytes })));
const textOf = (buf) => (buf ? buf.toString("utf8") : null);

function memberRows(ws, approved, working, withText) {
  const a = new Map((approved?.members ?? []).map((m) => [m.path, m]));
  const w = new Map((working?.members ?? []).map((m) => [m.path, m]));
  return [...new Set([...a.keys(), ...w.keys()])].sort().map((p) => {
    const am = a.get(p);
    const wm = w.get(p);
    const change = !am ? "added" : !wm ? "removed" : am.sha256 === wm.sha256 ? "same" : "changed";
    const row = { path: p, change, approvedSha256: am?.sha256 ?? null, currentSha256: wm?.sha256 ?? null, bytes: wm?.bytes ?? am?.bytes ?? 0 };
    if (withText && change !== "same") Object.assign(row, { approvedText: am ? textOf(readObject(ws, am.sha256)) : null, currentText: wm ? textOf(wm.buf) : null });
    return row;
  });
}

/**
 * What waits for the owner, read in one pass so the page shows exactly what its digests name:
 *   { status, error?, groups: [{ group, kind, state, approved, current, members?, commands?, restore? }], held }
 * state: new | change | removal | invalid | damaged | restore. Empty unless the state is ok.
 */
export function pendingGroups(ws, { withText = false } = {}) {
  const read = readActivation(ws);
  const scan = scanSkills(ws);
  const views = scanViews(ws);
  const held = [...scan.held, ...views.held];
  if (read.status !== "ok") return { status: read.status, ...(read.error ? { error: read.error } : {}), groups: [], held };
  const groups = read.state.groups;
  const requests = readRequests(ws);
  const keys = new Set([...scan.groups.map((g) => g.key), ...views.groups.map((g) => g.key), ...scanPages(ws), ...Object.keys(requests.checks), ...Object.keys(groups)]);
  const out = [];
  for (const key of [...keys].sort()) {
    const entry = groups[key];
    const kind = key.split(":")[0];
    if (kind !== "check" && !groupFolder(ws, key)) continue; // no single project folder holds this key now
    let working;
    try {
      working = workingGroup(ws, key, requests);
    } catch (e) {
      if (e.code !== "stale") throw e;
      working = { kind, key, digest: null, members: [], problem: "changing" };
    }
    const damage = entry ? revisionDamage(ws, key, kind, entry, working) : null;
    const approvedDigest = damage ? null : effectiveDigest(entry);
    const approved = entry ? { revision: entry.revision, digest: entry.digest, effectiveDigest: approvedDigest, approvedAt: entry.approvedAt, origin: entry.origin } : null;
    const current = working ? { digest: working.digest, problem: working.problem ?? null, bytes: working.bytes } : null;
    // An observed check with no command is nothing to approve while nothing is approved: approving
    // it would only write a removal that never settles. Once a list is approved, emptying it is a change.
    const state = damage ? "damaged" : working?.problem ? "invalid" : !working ? (approvedDigest && kind !== "check" ? "removal" : null) : !approvedDigest ? (emptyCheck(working) ? null : "new") : working.digest !== approvedDigest ? "change" : null;
    const row = (s) => ({
      group: key, kind, state: s, approved, current,
      ...(kind === "check" ? { commands: { approved: entry && !damage ? entry.commands : [], current: working?.commands ?? [] } } : { members: memberRows(ws, damage ? null : entry, working, withText) }),
      history: receiptsOf(key, entry),
    });
    if (state) out.push(row(state));
    const req = requests.restores[key];
    if (req && entry) {
      const target = entry.previous.find((p) => p.revision === req.toRevision);
      const r = row("restore");
      r.restore = { toRevision: req.toRevision, requestedAt: req.requestedAt, targetDigest: target?.digest ?? null, available: Boolean(target && !revisionDamage(ws, key, kind, target)) };
      if (kind !== "check" && target) r.members = memberRows(ws, entry, { members: target.members.map((m) => ({ ...m, buf: withText ? readObject(ws, m.sha256) : null })) }, withText);
      if (kind === "check" && target) r.commands = { approved: entry.commands, current: target.commands };
      out.push(r);
    }
  }
  return { status: "ok", groups: out, held };
}

function nextEntry(entry, kind, group, origin, at) {
  const rev = {
    revision: (entry?.revision ?? 0) + 1,
    digest: kind === "check" ? groupDigest({ kind, key: group.key, commands: group.commands }) : groupDigest({ kind, key: group.key, members: group.members }),
    bytes: group.bytes,
    [kind === "check" ? "commands" : "members"]: kind === "check" ? group.commands : strip(group),
    approvedAt: at,
    origin,
  };
  rev.receipt = receiptId(group.key, effectiveDigest(entry), isTombstone({ ...rev, kind }) ? null : rev.digest);
  const previous = entry ? [Object.fromEntries(Object.entries(entry).filter(([k]) => k !== "kind" && k !== "previous")), ...entry.previous].slice(0, LIMITS.history) : [];
  return { kind, ...rev, previous };
}

const tick = (opts, step) => opts.fault?.(step);

/** Commit a new state: validate, then one atomic rename (the approval). Then rebuild delivery and drop unreferenced objects. */
function commit(ws, state, opts) {
  state.changeId = crypto.randomUUID();
  tick(opts, "before-state");
  writeState(ws, state);
  tick(opts, "after-state");
  // The approval happened. A copy that cannot be rebuilt now (a file held open) is reported, not
  // thrown: the next ensureMaterialized (sync, activation.mjs status) rebuilds it.
  try {
    const { problems } = materializeLocked(ws);
    collectGarbageLocked(ws);
    return problems.length ? { problems } : {};
  } catch (e) {
    return { problems: [{ group: "*", code: "error", error: String(e?.message ?? e) }] };
  }
}

/**
 * Approve the working version of one group (or its removal when it is gone). Both digests
 * must be what the page showed: otherwise `stale` and nothing is written. Approving what
 * is already approved returns { alreadyApproved: true } with the first receipt.
 * Returns { group, revision, digest, receipt, alreadyApproved }.
 */
export function approveGroup(ws, { group, expectedCurrentDigest, expectedApprovedDigest, now = new Date(), ...opts } = {}) {
  if (typeof group !== "string" || !/^(skill|check|view):/.test(group)) throw new ActivationError("not-found", "unknown group");
  const kind = group.split(":")[0];
  if (kind !== "check" && !groupFolder(ws, group)) throw new ActivationError("not-found", `${group} is not a group this core manages`);
  return withLock(ws, () => {
    tick(opts, "locked");
    const read = readActivation(ws);
    if (read.status !== "ok") throw new ActivationError("paused", "Activation is paused until the current set is approved (Approve current set). Nothing was approved.");
    const state = read.state;
    const entry = state.groups[group];
    const working = workingGroup(ws, group, readRequests(ws), { afterRead: opts.afterRead });
    if (kind === "check" && !working) throw new ActivationError("not-found", `${group} has no observed command list to approve`);
    tick(opts, "captured");
    if (entry) repairObjects(ws, entry, working);
    if (working?.problem) throw new ActivationError("invalid", `${group} cannot be approved: ${working.problem}.`, working.problem);
    const damage = entry ? revisionDamage(ws, group, kind, entry, working) : null;
    const approved = damage ? null : effectiveDigest(entry);
    const current = working?.digest ?? null;
    if (!damage && !approved && emptyCheck(working)) throw new ActivationError("not-found", `${group} has no command to approve`);
    if ((expectedCurrentDigest ?? null) !== current) throw new ActivationError("stale", `${group} changed since the page was loaded; review it again. Nothing was approved.`);
    if (!damage && approved === current) {
      if (!entry) throw new ActivationError("not-found", `${group} has nothing to approve`);
      return { group, revision: entry.revision, digest: entry.digest, receipt: entry.receipt, alreadyApproved: true };
    }
    if ((expectedApprovedDigest ?? null) !== approved) throw new ActivationError("stale", `The approved revision of ${group} changed since the page was loaded. Nothing was approved.`);
    for (const m of working?.members ?? []) {
      putObject(ws, m.sha256, m.buf);
      tick(opts, "object");
    }
    const next = nextEntry(entry, kind, working ?? (kind === "check" ? checkGroup(group, []) : groupFromMembers(kind, group, [])), "approve", now.toISOString());
    state.groups[group] = next;
    const after = commit(ws, state, opts);
    return { group, revision: next.revision, digest: next.digest, receipt: next.receipt, alreadyApproved: false, ...after };
  });
}

// ---------------------------------------------------------------- the first approval

const git = (ws, args, input) => spawnSync("git", ["-C", ws, ...args], { input, maxBuffer: 64 * 1024 * 1024, windowsHide: true });

/** Skill groups as committed at HEAD: Map key -> group (with bytes), or null when the workspace has no git HEAD. */
export function headSkillGroups(ws) {
  if (git(ws, ["rev-parse", "--verify", "--quiet", "HEAD"]).status !== 0) return null;
  const roots = Object.entries(SKILL_ROOTS).map(([root, { dir }]) => ({ root, prefix: `${dir.join("/")}/` }));
  const r = git(ws, ["ls-tree", "-r", "-z", "HEAD", "--", ...roots.map((x) => x.prefix.slice(0, -1))]);
  if (r.status !== 0) return null;
  const files = new Map();
  const problems = new Map();
  for (const line of r.stdout.toString("utf8").split("\0").filter(Boolean)) {
    const m = /^(\d+) (\w+) ([0-9a-f]+)\t(.*)$/s.exec(line);
    if (!m) continue;
    const [, mode, , oid, p] = m;
    const root = roots.find((x) => p.startsWith(x.prefix));
    if (!root) continue;
    const [name, ...rest] = p.slice(root.prefix.length).split("/");
    if (!SKILL_NAME.test(name) || !rest.length) continue; // a link at the folder itself is not a group
    if (rest.some((s) => SKIP.has(s))) continue;
    const key = skillKey(root.root, name);
    if (!files.has(key)) files.set(key, []);
    if (mode === "120000" || mode === "160000") problems.set(key, "linked-member");
    else files.get(key).push({ path: rest.join("/"), oid });
  }
  const oids = [...files.values()].flat().map((f) => f.oid);
  const blobs = new Map();
  if (oids.length) {
    const out = git(ws, ["cat-file", "--batch"], Buffer.from(oids.join("\n") + "\n"));
    if (out.status !== 0) return null;
    let at = 0;
    const buf = out.stdout;
    for (const oid of oids) {
      const nl = buf.indexOf(0x0a, at);
      const h = /^([0-9a-f]+) (\w+) (\d+)$/.exec(buf.subarray(at, nl).toString("utf8"));
      at = nl + 1;
      if (!h) continue;
      blobs.set(oid, buf.subarray(at, at + Number(h[3])));
      at += Number(h[3]) + 1;
    }
  }
  const groups = new Map();
  for (const [key, list] of files) {
    const bad = list.find((f) => memberPathProblem(f.path)) ? "bad-path" : null;
    const g = groupFromMembers("skill", key, list.map((f) => ({ path: f.path, buf: blobs.get(f.oid) ?? Buffer.alloc(0) })), problems.get(key) ?? bad);
    g.oids = new Map(list.map((f) => [f.path, f.oid])); // the HEAD blob id of each member
    groups.set(key, g);
  }
  return groups;
}

/**
 * The skill groups whose working files hold exactly the committed content: same member paths,
 * and each file, hashed by git from its bytes on disk through its clean filters (so a CRLF
 * checkout under core.autocrlf hashes equal), has the HEAD blob id. It reads the files
 * themselves, never git's status cache, so a change hidden with assume-unchanged or
 * skip-worktree is still a change. A Set of keys.
 */
export function committedAsWorking(ws, head, candidates) {
  const same = candidates.filter(({ key, working }) => {
    const g = head.get(key);
    return g && !g.problem && working && !working.problem && g.members.map((m) => m.path).join("\0") === working.members.map((m) => m.path).join("\0");
  });
  const paths = same.flatMap(({ rel, working }) => working.members.map((m) => `${rel}/${m.path}`));
  if (!paths.length || paths.some((p) => /[\r\n]/.test(p))) return new Set();
  const r = git(ws, ["hash-object", "--stdin-paths"], Buffer.from(paths.join("\n") + "\n"));
  if (r.status !== 0) return new Set();
  const oids = r.stdout.toString("utf8").trim().split("\n");
  if (oids.length !== paths.length) return new Set();
  const out = new Set();
  let i = 0;
  for (const { key, working } of same) {
    const want = head.get(key).oids;
    if (working.members.every((m) => oids[i++] === want.get(m.path))) out.add(key);
  }
  return out;
}

/**
 * What "Approve current set" would approve, without writing:
 *   { source: "head" | "files", approve: [{ group, kind, digest, bytes, count, uncommitted, commands? }], waiting: [{ group, reason }] }
 * Skills are taken as committed at git HEAD (the current files without git); checks as
 * last observed; view code is never part of it. `groups` (not for display) holds the bytes.
 */
export function currentSetPreview(ws) {
  const head = headSkillGroups(ws);
  const scan = scanSkills(ws);
  const out = { source: head ? "head" : "files", approve: [], waiting: [], groups: new Map() };
  const captured = scan.groups.map((s) => {
    try {
      return { ...s, working: workingGroup(ws, s.key), changing: false };
    } catch {
      return { ...s, working: null, changing: true }; // the committed version still decides
    }
  });
  const rootDir = (root) => SKILL_ROOTS[root].dir.join("/");
  const clean = head ? committedAsWorking(ws, head, captured.map((c) => ({ key: c.key, rel: `${rootDir(c.root)}/${c.name}`, working: c.working }))) : new Set();
  for (const s of captured) {
    const { working, changing } = s;
    let g = head ? head.get(s.key) : working;
    if (!g && !working && !changing) continue; // an empty folder (no member) is nothing to approve
    // The working files hold exactly the committed content: approve their bytes, which are what
    // HEAD checks out on this machine (line endings included).
    if (clean.has(s.key)) g = working;
    if (!g) {
      out.waiting.push({ group: s.key, reason: "not-committed" });
      continue;
    }
    if (g.problem) {
      out.waiting.push({ group: s.key, reason: g.problem });
      continue;
    }
    out.groups.set(s.key, g);
    out.approve.push({ group: s.key, kind: "skill", digest: g.digest, bytes: g.bytes, count: g.members.length, uncommitted: working?.digest !== g.digest });
  }
  for (const h of scan.held) out.waiting.push({ group: h.key, reason: h.reason });
  for (const [key, seen] of Object.entries(readRequests(ws).checks)) {
    const g = checkGroup(key, seen.commands);
    if (g.problem) {
      out.waiting.push({ group: key, reason: g.problem });
      continue;
    }
    if (emptyCheck(g)) continue; // no command: nothing to approve
    out.groups.set(key, g);
    out.approve.push({ group: key, kind: "check", digest: g.digest, bytes: g.bytes, count: g.commands.length, uncommitted: false, commands: g.commands });
  }
  out.approve.sort((a, b) => (a.group < b.group ? -1 : 1));
  return out;
}

/**
 * The owner's "Approve current set": the first approval on a machine, and the recovery
 * after damage (`replaceDamaged`, which keeps the damaged file beside the new one).
 * `expected` ({ group: digest }) must be exactly the set on disk, or nothing is written.
 */
export function approveCurrentGroups(ws, { expected, replaceDamaged = false, now = new Date(), ...opts } = {}) {
  if (!expected || typeof expected !== "object" || Array.isArray(expected)) throw new ActivationError("stale", "The approved set is missing; reload the page.");
  return withLock(ws, () => {
    const read = readActivation(ws);
    if (read.status === "ok" || (read.status === "corrupt" && !replaceDamaged)) throw new ActivationError("exists", "An activation state already exists; approve changes one by one.");
    const preview = currentSetPreview(ws);
    const want = Object.entries(expected).map(([k, d]) => `${k}=${d}`).sort();
    const have = preview.approve.map((a) => `${a.group}=${a.digest}`).sort();
    if (JSON.stringify(want) !== JSON.stringify(have)) throw new ActivationError("stale", "The set changed since the page was loaded; review it again. Nothing was approved.");
    const at = now.toISOString();
    const groups = {};
    for (const [key, g] of preview.groups) {
      for (const m of g.members ?? []) putObject(ws, m.sha256, m.buf);
      groups[key] = nextEntry(null, g.kind, g, "baseline", at);
    }
    tick(opts, "objects");
    if (read.status === "corrupt" && fs.existsSync(stateFile(ws))) fs.renameSync(stateFile(ws), `${stateFile(ws)}.damaged-${at.replace(/[:.]/g, "-")}`);
    const after = commit(ws, { schema: "dodd.activation/1", workspace: workspaceKey(ws), changeId: "", baselineAt: at, groups }, opts);
    return { approved: Object.keys(groups).sort(), waiting: preview.waiting, source: preview.source, ...after };
  });
}

/** Record a restore request (any local caller). Approves nothing; one open request per group. */
export function requestRestore(ws, { group, toRevision, now = new Date() }) {
  if (typeof group !== "string" || !Number.isSafeInteger(toRevision)) throw new ActivationError("bad-request", "group and toRevision are required");
  return withLock(ws, () => {
    // Only a kept, earlier revision of an approved group can be requested: anything else is refused, not recorded.
    const read = readActivation(ws);
    const entry = read.status === "ok" ? read.state.groups[group] : undefined;
    if (!entry) throw new ActivationError("not-found", `${group} has no approved revision`);
    if (!entry.previous.some((p) => p.revision === toRevision)) throw new ActivationError("unavailable", `Revision ${toRevision} of ${group} is not a kept earlier revision.`);
    const r = readRequests(ws);
    r.restores[group] = { toRevision, requestedAt: now.toISOString() };
    writeRequests(ws, r);
    return { group, toRevision };
  });
}

/**
 * The owner's "Approve restore": a new revision (current + 1) whose members are the target's.
 * The working files are not touched. `stale` when either digest moved; `unavailable` when the
 * target is no longer kept or its objects are gone.
 */
export function approveRestore(ws, { group, toRevision, expectedApprovedDigest, expectedTargetDigest, now = new Date(), ...opts } = {}) {
  return withLock(ws, () => {
    const read = readActivation(ws);
    if (read.status !== "ok") throw new ActivationError("paused", "Activation is paused until the current set is approved. Nothing was restored.");
    const state = read.state;
    const entry = state.groups[group];
    if (!entry) throw new ActivationError("not-found", `${group} has no approved revision`);
    if ((expectedApprovedDigest ?? null) !== entry.digest) throw new ActivationError("stale", `The approved revision of ${group} changed since the page was loaded. Nothing was restored.`);
    const target = entry.previous.find((p) => p.revision === toRevision);
    if (!target || revisionDamage(ws, group, entry.kind, target)) throw new ActivationError("unavailable", `Revision ${toRevision} of ${group} is no longer kept.`);
    if ((expectedTargetDigest ?? null) !== target.digest) throw new ActivationError("stale", `Revision ${toRevision} of ${group} is not what the page showed. Nothing was restored.`);
    const src = entry.kind === "check" ? { key: group, commands: target.commands, bytes: target.bytes } : { key: group, members: target.members, bytes: target.bytes };
    const next = nextEntry(entry, entry.kind, src, "restore", now.toISOString());
    state.groups[group] = next;
    const after = commit(ws, state, opts);
    const r = readRequests(ws);
    if (r.restores[group]) {
      delete r.restores[group];
      writeRequests(ws, r);
    }
    return { group, revision: next.revision, digest: next.digest, receipt: next.receipt, alreadyApproved: false, ...after };
  });
}

