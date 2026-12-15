// Delivery of approved skills (docs/activation.md): out/skills/<claude|agents>/<name>/
// holds exactly the approved members plus .dodd-activation.json, rebuilt from objects.
// Sync links harness homes to these folders, never to the working skill folders.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { SKILL_ROOTS, activationDir, readActivation, readObject, renameRetry, scanSkills, sha256, withLock } from "./store.mjs";
import { effectiveDigest, isTombstone, repairObjects, revisionDamage, workingGroup } from "./groups.mjs";

const MARKER = ".dodd-activation.json";
const outRoot = (ws) => path.join(activationDir(ws), "out", "skills");
export const outDir = (ws, root, name) => path.join(outRoot(ws), root, name);
const parseSkill = (key) => /^skill:(claude|agents)\/(.+)$/.exec(key);
const markerText = (key, rev) => JSON.stringify({ group: key, revision: rev.revision, digest: rev.digest }, null, 1) + "\n";

/** Every file under a delivered folder ({ rel: Buffer }), or null when it holds a link or something that is not a file. */
function readTree(dir) {
  const out = new Map();
  const walk = (abs, rel) => {
    for (const d of fs.readdirSync(abs, { withFileTypes: true })) {
      const p = rel ? `${rel}/${d.name}` : d.name;
      if (d.isSymbolicLink()) return false;
      if (d.isDirectory()) {
        if (walk(path.join(abs, d.name), p) === false) return false;
      } else if (d.isFile()) out.set(p, fs.readFileSync(path.join(abs, d.name)));
      else return false;
    }
    return true;
  };
  try {
    if (fs.lstatSync(dir).isSymbolicLink()) return null;
    return walk(dir, "") ? out : null;
  } catch {
    return null;
  }
}

/** True when a delivered folder holds exactly this revision. */
function holds(tree, key, rev) {
  if (!tree || tree.size !== rev.members.length + 1) return false;
  if (tree.get(MARKER)?.toString("utf8") !== markerText(key, rev)) return false;
  return rev.members.every((m) => tree.has(m.path) && sha256(tree.get(m.path)) === m.sha256);
}

const rm = (p) => fs.rmSync(p, { recursive: true, force: true, maxRetries: 3 });

/**
 * Make out/ equal the approved state. Under the lock. Returns { changed, problems }:
 * changed lists the groups whose copy was written or removed; problems lists
 * { group, code } with code damaged | stale-output | tampered-output.
 * With no usable state the delivered copies are removed: nothing is supplied.
 * rename is a test hook for a folder that cannot be moved. A link where one of the store's own
 * folders belongs (out/, out/skills/<root>/, staging/) is never followed: nothing is written
 * or removed, and the problem is tampered-output.
 */
export function materializeLocked(ws, { rename = renameRetry } = {}) {
  const changed = [];
  const problems = [];
  const base = activationDir(ws);
  const own = [base, path.join(base, "out"), outRoot(ws), path.join(base, "staging"), ...Object.keys(SKILL_ROOTS).map((r) => path.join(outRoot(ws), r))];
  if (own.some(isLink)) return { changed, problems: [{ group: "*", code: "tampered-output" }] };
  const read = readActivation(ws);
  const desired = new Map();
  if (read.status === "ok") {
    for (const [key, entry] of Object.entries(read.state.groups)) {
      const m = parseSkill(key);
      if (!m || isTombstone(entry)) continue;
      let working = null;
      try {
        working = workingGroup(ws, key);
      } catch {
        /* changing: objects alone decide */
      }
      repairObjects(ws, entry, working);
      if (revisionDamage(ws, key, "skill", entry)) {
        problems.push({ group: key, code: "damaged" });
        continue;
      }
      desired.set(`${m[1]}/${m[2]}`, { key, entry });
    }
  }
  for (const root of Object.keys(SKILL_ROOTS)) {
    let names = [];
    try {
      names = fs.readdirSync(path.join(outRoot(ws), root));
    } catch {
      continue;
    }
    for (const name of names) {
      if (name.startsWith(".old-") || desired.has(`${root}/${name}`)) continue;
      try {
        rm(path.join(outRoot(ws), root, name));
        changed.push(`skill:${root}/${name}`);
      } catch {
        problems.push({ group: `skill:${root}/${name}`, code: "tampered-output" });
      }
    }
  }
  for (const [id, { key, entry }] of desired) {
    const [root, name] = id.split("/");
    const dir = outDir(ws, root, name);
    const tree = fs.existsSync(dir) ? readTree(dir) : null;
    if (holds(tree, key, entry)) continue;
    const stage = path.join(activationDir(ws), "staging", crypto.randomUUID());
    for (const m of entry.members) {
      fs.mkdirSync(path.dirname(path.join(stage, m.path)), { recursive: true });
      fs.writeFileSync(path.join(stage, m.path), readObject(ws, m.sha256));
    }
    fs.mkdirSync(stage, { recursive: true });
    fs.writeFileSync(path.join(stage, MARKER), markerText(key, entry));
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    const aside = path.join(path.dirname(dir), `.old-${name}-${crypto.randomBytes(4).toString("hex")}`);
    try {
      if (fs.existsSync(dir) || isLink(dir)) rename(dir, aside);
    } catch {
      // A copy held open cannot be replaced: say whether it is an earlier approved revision or foreign bytes.
      rm(stage);
      problems.push({ group: key, code: entry.previous.some((p) => holds(tree, key, p)) ? "stale-output" : "tampered-output" });
      continue;
    }
    renameRetry(stage, dir);
    try {
      rm(aside);
    } catch {
      /* collected later */
    }
    changed.push(key);
  }
  return { changed, problems };
}

const isLink = (p) => {
  try {
    return fs.lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
};

/**
 * Check the delivered copies without changing anything (doctor): { problems } with code
 * stale-output (missing, or an earlier approved revision) or tampered-output (other bytes,
 * or a link where a store folder belongs). Sync and activation.mjs status rebuild them.
 */
export function verifyOutputs(ws) {
  const read = readActivation(ws);
  if (read.status !== "ok") return { problems: [] };
  const base = activationDir(ws);
  const own = [base, path.join(base, "out"), outRoot(ws), ...Object.keys(SKILL_ROOTS).map((r) => path.join(outRoot(ws), r))];
  if (own.some(isLink)) return { problems: [{ group: "*", code: "tampered-output" }] };
  const problems = [];
  for (const [key, entry] of Object.entries(read.state.groups)) {
    const m = parseSkill(key);
    if (!m || isTombstone(entry)) continue;
    const dir = outDir(ws, m[1], m[2]);
    const tree = fs.existsSync(dir) || isLink(dir) ? readTree(dir) : null;
    if (holds(tree, key, entry)) continue;
    const earlier = !fs.existsSync(dir) || entry.previous.some((p) => holds(tree, key, p));
    problems.push({ group: key, code: earlier ? "stale-output" : "tampered-output" });
  }
  return { problems };
}

/** Make out/ equal the approved state (takes the lock; writes nothing where there is no store). Run by sync, the CLI and doctor. */
export const ensureMaterialized = (ws, opts = {}) => (fs.existsSync(activationDir(ws)) ? withLock(ws, () => materializeLocked(ws, opts), { waitMs: opts.waitMs }) : { changed: [], problems: [] });

/** Remove objects no kept revision names, and staging and aside leftovers. Under the lock. */
export function collectGarbageLocked(ws) {
  const read = readActivation(ws);
  let removed = 0;
  if (read.status === "ok") {
    const keep = new Set(Object.values(read.state.groups).flatMap((e) => [e, ...e.previous]).flatMap((r) => (r.members ?? []).map((m) => m.sha256)));
    const objects = path.join(activationDir(ws), "objects");
    for (const name of fs.existsSync(objects) ? fs.readdirSync(objects) : []) {
      if (keep.has(name)) continue;
      try {
        fs.rmSync(path.join(objects, name), { force: true });
        removed++;
      } catch {
        /* next time */
      }
    }
  }
  const leftovers = [path.join(activationDir(ws), "staging")];
  for (const root of Object.keys(SKILL_ROOTS)) {
    const dir = path.join(outRoot(ws), root);
    if (fs.existsSync(dir)) for (const n of fs.readdirSync(dir)) if (n.startsWith(".old-")) leftovers.push(path.join(dir, n));
  }
  for (const p of leftovers) {
    try {
      rm(p);
    } catch {
      /* held open: next time */
    }
  }
  return { removed };
}
export const collectGarbage = (ws) => withLock(ws, () => collectGarbageLocked(ws));

/**
 * The approved skills to deliver to a harness home (B's skill delivery calls this, and only this):
 *   { status: "ok" | "none" | "corrupt", skills: [{ name, dir, digest, revision }], held: [{ name, reason }], problems }
 * It first makes out/ equal the state; a skill whose copy is not right is held, not listed. A
 * problem with group "*" (busy: another writer holds the lock; tampered-output) means the copies
 * could not be checked: a caller keeps what it delivered before rather than removing it.
 */
export function approvedSkills(ws, { harness }) {
  const root = Object.entries(SKILL_ROOTS).find(([, r]) => r.harness === harness)?.[0];
  if (!root) throw new Error(`unknown harness ${harness}`);
  let problems = [];
  try {
    problems = ensureMaterialized(ws, { waitMs: 2000 }).problems; // a reader waits briefly, then reports busy
  } catch (e) {
    problems = [{ group: "*", code: e.code === "busy" ? "busy" : "error" }];
  }
  const read = readActivation(ws);
  if (read.status !== "ok") return { status: read.status, skills: [], held: [], problems };
  const skills = [];
  const held = [];
  const delivered = new Set();
  for (const [key, entry] of Object.entries(read.state.groups)) {
    const m = parseSkill(key);
    if (!m || m[1] !== root || !effectiveDigest(entry)) continue;
    const dir = outDir(ws, root, m[2]);
    if (!holds(readTree(dir), key, entry)) {
      held.push({ name: m[2], reason: problems.find((p) => p.group === key || p.group === "*")?.code ?? "damaged" });
      continue;
    }
    delivered.add(m[2]);
    skills.push({ name: m[2], dir, digest: entry.digest, revision: entry.revision });
  }
  const scan = scanSkills(ws);
  for (const g of scan.groups) if (g.root === root && !delivered.has(g.name) && !held.some((h) => h.name === g.name)) held.push({ name: g.name, reason: "new" });
  for (const h of scan.held) if (h.root === root && !delivered.has(h.name)) held.push({ name: h.name, reason: h.reason });
  return { status: "ok", skills: skills.sort((a, b) => (a.name < b.name ? -1 : 1)), held, problems };
}
