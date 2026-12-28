// The activation store (docs/activation.md): what Dodd supplies of workspace skills,
// pinned checks and project app code is the revision the owner approved on this
// machine, held as content-addressed bytes and selected by one state file.
//
//   <workspace>/.dodd/activation/
//     state.json       dodd.activation/1, the single commit point (replaced atomically)
//     state.json.lock  the writer lock (never stolen by age)
//     objects/<sha256> approved bytes, written once
//     requests.json    restore requests and observed checks; holds no authority
//     out/             approved copies for delivery, rebuilt from objects
//     staging/         work in progress
//
// Plain ESM with no dependency, so the plugin hooks can load it with no build step.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const STATE_SCHEMA = "dodd.activation/1";
/** The one line every surface prints while the state is none or corrupt. */
export const PAUSED_LINE = "Dodd-managed skills, Stop-hook checks and project apps are paused until the user approves the current set";
export const GROUP_SCHEMA = "dodd.activation-group/1";
export const REQUESTS_SCHEMA = "dodd.activation-requests/1";
export const LIMITS = Object.freeze({ memberBytes: 64 * 1024, members: 50, groupBytes: 512 * 1024, history: 10, stateBytes: 4 * 1024 * 1024, commands: 64, commandChars: 4000 });
export const GROUP_KEY = /^(skill|check|view):[A-Za-z0-9][A-Za-z0-9._/-]{0,159}$/;
export const SKILL_NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/;
export const CHECK_LABEL = /^[a-z][a-z0-9._-]{0,63}$/;
/** Skill roots: group key prefix -> folder under the workspace, and the harness that reads it. */
export const SKILL_ROOTS = Object.freeze({ claude: { dir: [".claude", "skills"], harness: "claude-code" }, agents: { dir: [".agents", "skills"], harness: "codex" } });
const SKIP_DIRS = new Set(["node_modules", ".git", "__pycache__"]);
const SKIP_FILES = new Set([".DS_Store", "Thumbs.db"]);
const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;
const HEX64 = /^[0-9a-f]{64}$/;

export class ActivationError extends Error {
  /** code: browser-only | stale | paused | exists | invalid | busy | unavailable | not-found | bad-request */
  constructor(code, message, detail) {
    super(message);
    this.code = code;
    if (detail !== undefined) this.detail = detail;
  }
}

// ---------------------------------------------------------------- paths and identity

export const activationDir = (ws) => path.join(ws, ".dodd", "activation");
export const stateFile = (ws) => path.join(activationDir(ws), "state.json");
export const requestsFile = (ws) => path.join(activationDir(ws), "requests.json");
export const objectFile = (ws, sha) => path.join(activationDir(ws), "objects", sha);

const physical = (p) => {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return path.resolve(p);
  }
};
/** The workspace key the private stores carry (the same digest as installedTaskWorkspace(root).key). */
export const workspaceKey = (ws) => sha256(JSON.stringify([physical(path.join(ws, "content")), physical(path.join(ws, ".dodd"))]));

export const sha256 = (data) => crypto.createHash("sha256").update(data).digest("hex");
export const canonical = (v) => (Array.isArray(v) ? v.map(canonical) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical(v[k])])) : v);

/** A group's digest: over its key, kind and members (sorted by path) or its command list. */
export function groupDigest({ kind, key, members, commands }) {
  const body = kind === "check" ? { schema: GROUP_SCHEMA, kind, key, commands } : { schema: GROUP_SCHEMA, kind, key, members: [...members].map(({ path: p, sha256: s, bytes }) => ({ path: p, sha256: s, bytes })).sort(byPath) };
  return sha256(JSON.stringify(canonical(body)));
}
const byPath = (a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
export const commandBytes = (commands) => Buffer.byteLength(JSON.stringify(commands));

// ---------------------------------------------------------------- files

/** Replace a file atomically: temp file, flush, rename. */
export function writeFileAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  const fd = fs.openSync(tmp, "w", 0o600);
  try {
    fs.writeFileSync(fd, data);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  renameRetry(tmp, file);
}

const TRANSIENT = new Set(["EBUSY", "EPERM", "EACCES", "EAGAIN"]);
const sleeper = new Int32Array(new SharedArrayBuffer(4));
const pause = (ms) => Atomics.wait(sleeper, 0, 0, ms);
/** Retry the errors Windows gives while another process holds or replaces a file. */
export function retry(fn, attempts = 6) {
  for (let i = 1; ; i++) {
    try {
      return fn();
    } catch (error) {
      if (!TRANSIENT.has(error?.code) || i >= attempts) throw error;
      pause(25 * i);
    }
  }
}
export const renameRetry = (from, to) => retry(() => fs.renameSync(from, to));

/** The writer lock: a competing writer waits up to `waitMs`, then fails busy. Never stolen by age. */
export function withLock(ws, fn, { waitMs = 10_000 } = {}) {
  const lock = `${stateFile(ws)}.lock`;
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  const token = crypto.randomUUID();
  const until = Date.now() + waitMs;
  for (;;) {
    try {
      fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, token }), { flag: "wx" });
      break;
    } catch (e) {
      if (e.code !== "EEXIST" && e.code !== "EPERM" && e.code !== "EACCES") throw e;
      if (Date.now() >= until) throw new ActivationError("busy", "Another activation write is in progress; try again. An interrupted writer leaves state.json.lock: check no Dodd process is writing, then remove it.");
      pause(25);
    }
  }
  try {
    return fn();
  } finally {
    try {
      if (JSON.parse(fs.readFileSync(lock, "utf8")).token === token) retry(() => fs.unlinkSync(lock)); // an antivirus scan can hold it briefly
    } catch {
      /* never remove another writer's lock */
    }
  }
}

/** Read a private file: a regular file with one link (and mode 0600 off Windows), opened then checked. A file's number can need all 64 bits. */
function readPrivate(file, max) {
  const before = fs.lstatSync(file, { bigint: true });
  const ok = (s) => s.isFile() && s.nlink === 1n && s.size <= max && (process.platform === "win32" || (s.mode & 0o077n) === 0n);
  if (!ok(before)) throw Object.assign(new Error("not a private regular file"), { code: "EINVALID" });
  return retry(() => {
    const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    try {
      const s = fs.fstatSync(fd, { bigint: true });
      if (!ok(s) || s.ino !== before.ino || s.dev !== before.dev) throw Object.assign(new Error("changed while opening"), { code: "EINVALID" });
      return fs.readFileSync(fd, "utf8");
    } finally {
      fs.closeSync(fd);
    }
  });
}

// ---------------------------------------------------------------- state

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const exactKeys = (o, required, optional = []) => isObj(o) && required.every((k) => Object.hasOwn(o, k)) && Object.keys(o).every((k) => required.includes(k) || optional.includes(k));
const isTime = (v) => typeof v === "string" && !Number.isNaN(Date.parse(v));
const isCount = (v) => Number.isSafeInteger(v) && v >= 0;

function validMember(m) {
  return exactKeys(m, ["path", "sha256", "bytes"]) && typeof m.path === "string" && !memberPathProblem(m.path) && HEX64.test(m.sha256) && isCount(m.bytes);
}
function validCommand(c) {
  return exactKeys(c, ["label", "command"]) && CHECK_LABEL.test(c.label) && typeof c.command === "string" && c.command.length <= LIMITS.commandChars;
}
function validRevision(kind, r, keys) {
  if (!exactKeys(r, keys) || !Number.isSafeInteger(r.revision) || r.revision < 1 || !HEX64.test(r.digest) || !isCount(r.bytes) || !isTime(r.approvedAt)) return false;
  if (typeof r.receipt !== "string" || !/^[0-9a-f]{32}$/.test(r.receipt) || !["baseline", "approve", "restore"].includes(r.origin)) return false;
  return kind === "check" ? Array.isArray(r.commands) && r.commands.length <= LIMITS.commands && r.commands.every(validCommand) : Array.isArray(r.members) && r.members.length <= LIMITS.members && r.members.every(validMember);
}
const REV_KEYS = (kind) => ["revision", "digest", "bytes", kind === "check" ? "commands" : "members", "approvedAt", "receipt", "origin"];

/** Why a parsed state does not have the strict shape, or null. Per-group integrity (digests, objects) is `damaged`, checked apart. */
export function stateProblem(value, key) {
  if (!exactKeys(value, ["schema", "workspace", "changeId", "baselineAt", "groups"])) return "it has missing or unknown keys";
  if (value.schema !== STATE_SCHEMA) return `unsupported schema ${JSON.stringify(value.schema)}`;
  if (value.workspace !== key) return "it belongs to another workspace";
  if (typeof value.changeId !== "string" || !isTime(value.baselineAt) || !isObj(value.groups)) return "it has the wrong shape";
  for (const [k, g] of Object.entries(value.groups)) {
    if (!GROUP_KEY.test(k) || !isObj(g) || !["skill", "check", "view"].includes(g.kind) || g.kind !== k.split(":")[0]) return `group ${k} has the wrong shape`;
    if (!validRevision(g.kind, g, ["kind", ...REV_KEYS(g.kind), "previous"]) || !Array.isArray(g.previous) || g.previous.length > LIMITS.history) return `group ${k} has the wrong shape`;
    if (!g.previous.every((p) => validRevision(g.kind, p, REV_KEYS(g.kind)))) return `group ${k} has a bad history entry`;
  }
  return null;
}

/**
 * The state, read once:
 *   { status: "none" }                     no state.json: nothing of these kinds is supplied
 *   { status: "ok", state }
 *   { status: "corrupt", error }           unreadable, wrong shape or workspace, too large, a link
 */
export function readActivation(ws) {
  let text;
  try {
    text = readPrivate(stateFile(ws), LIMITS.stateBytes);
  } catch (error) {
    if (error?.code === "ENOENT") return { status: "none" };
    return { status: "corrupt", error: error?.code === "EINVALID" ? "it is not a private regular file under 4 MiB" : `it cannot be read (${error?.code ?? "error"})` };
  }
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    return { status: "corrupt", error: "it is not valid JSON" };
  }
  const problem = stateProblem(value, workspaceKey(ws));
  return problem ? { status: "corrupt", error: problem } : { status: "ok", state: value };
}

export function writeState(ws, state) {
  const problem = stateProblem(state, workspaceKey(ws));
  if (problem) throw new Error(`refusing to write an invalid activation state: ${problem}`);
  const text = JSON.stringify(state, null, 1);
  if (Buffer.byteLength(text) > LIMITS.stateBytes) throw new ActivationError("invalid", "The activation state would exceed 4 MiB.", "too-large");
  writeFileAtomic(stateFile(ws), text);
}

/** requests.json as it is: undefined when there is none, null when it can't be read or has the wrong shape. */
function parseRequests(ws) {
  try {
    const v = JSON.parse(readPrivate(requestsFile(ws), LIMITS.stateBytes));
    return exactKeys(v, ["schema", "restores", "checks"]) && v.schema === REQUESTS_SCHEMA && isObj(v.restores) && isObj(v.checks) ? v : null;
  } catch (error) {
    return error?.code === "ENOENT" ? undefined : null;
  }
}
/** Restore requests and observed checks. Never authority: a bad file reads as empty. */
export const readRequests = (ws) => parseRequests(ws) ?? { schema: REQUESTS_SCHEMA, restores: {}, checks: {} };
/** True when requests.json is there but readRequests can't give what it holds. A missing file is normal: nothing was recorded. */
export const requestsDamaged = (ws) => parseRequests(ws) === null;
export const writeRequests = (ws, r) => writeFileAtomic(requestsFile(ws), JSON.stringify(r, null, 1));

// ---------------------------------------------------------------- objects

/** Verify an object's bytes; returns the buffer or null. */
export function readObject(ws, sha) {
  try {
    const buf = fs.readFileSync(objectFile(ws, sha));
    return sha256(buf) === sha ? buf : null;
  } catch {
    return null;
  }
}
/** Write an object from bytes already hashed (never by re-reading a source); an existing wrong one is replaced. */
export function putObject(ws, sha, buf) {
  if (readObject(ws, sha)) return false;
  if (sha256(buf) !== sha) throw new Error("object bytes do not match their hash");
  writeFileAtomic(objectFile(ws, sha), buf);
  return true;
}

// ---------------------------------------------------------------- capture

/** Why a member path is not allowed, or null. */
export function memberPathProblem(p) {
  if (typeof p !== "string" || !p || p.includes("\\") || p.includes(":")) return "bad-path";
  for (const seg of p.split("/")) {
    if (!seg || seg === "." || seg === ".." || /[. ]$/.test(seg) || RESERVED.test(seg)) return "bad-path";
  }
  return null;
}

const utf8 = new TextDecoder("utf-8", { fatal: true });
/** Check captured members against the limits; returns the first problem code or null. */
export function membersProblem(members) {
  if (members.length > LIMITS.members) return "too-many";
  let total = 0;
  const folded = new Set();
  for (const m of members) {
    const bad = memberPathProblem(m.path);
    if (bad) return bad;
    if (m.bytes > LIMITS.memberBytes) return "member-too-large";
    total += m.bytes;
    const low = m.path.toLowerCase();
    if (folded.has(low)) return "case-collision";
    folded.add(low);
    if (m.buf) {
      try {
        utf8.decode(m.buf);
      } catch {
        return "binary-member";
      }
    }
  }
  return total > LIMITS.groupBytes ? "too-large" : null;
}
/** A group from members ({ path, buf }): { kind, key, digest, bytes, members, problem }; digest is null when there is a problem. */
export function groupFromMembers(kind, key, files, problem = null) {
  const members = files.map((f) => ({ path: f.path, sha256: f.buf ? sha256(f.buf) : null, bytes: f.bytes ?? f.buf.length, buf: f.buf })).sort(byPath);
  const p = problem ?? membersProblem(members);
  return { kind, key, digest: p ? null : groupDigest({ kind, key, members }), bytes: members.reduce((n, m) => n + m.bytes, 0), members, problem: p };
}

/**
 * Capture a folder as a group: every regular file except the skip list, each read once.
 * A link anywhere is `linked-member`; a member that moved while being read is `stale`.
 * Returns null when the folder does not exist. afterRead is a test hook.
 */
export function captureFolder(kind, key, dir, { afterRead } = {}) {
  let top;
  try {
    top = fs.lstatSync(dir);
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
  if (top.isSymbolicLink() || !top.isDirectory()) return groupFromMembers(kind, key, [], "linked-member");
  const found = [];
  let problem = null;
  const walk = (abs, rel) => {
    for (const d of fs.readdirSync(abs, { withFileTypes: true })) {
      if (found.length > LIMITS.members) return;
      const p = rel ? `${rel}/${d.name}` : d.name;
      if (d.isSymbolicLink()) problem ??= "linked-member";
      else if (d.isDirectory()) {
        if (!SKIP_DIRS.has(d.name)) walk(path.join(abs, d.name), p);
      } else if (d.isFile()) {
        if (!SKIP_FILES.has(d.name)) found.push({ path: p, full: path.join(abs, d.name) });
      } else problem ??= "bad-path";
    }
  };
  walk(dir, "");
  const files = found.map((f) => {
    const before = fs.statSync(f.full);
    return { ...f, before, bytes: before.size, buf: before.size <= LIMITS.memberBytes ? fs.readFileSync(f.full) : null };
  });
  afterRead?.();
  // Every member read; a size or mtime that moved since means it changed during capture.
  for (const f of files) {
    let after = null;
    try {
      after = fs.statSync(f.full);
    } catch {
      /* removed */
    }
    if (!after || after.size !== f.before.size || after.mtimeMs !== f.before.mtimeMs || (f.buf && f.buf.length !== after.size)) {
      throw new ActivationError("stale", `${key} changed while it was being read; review it again.`);
    }
  }
  return groupFromMembers(kind, key, files, problem ?? (found.length > LIMITS.members ? "too-many" : null));
}

// ---------------------------------------------------------------- skills

export const skillKey = (root, name) => `skill:${root}/${name}`;
export function skillFolder(ws, key) {
  const m = /^skill:(claude|agents)\/(.+)$/.exec(key);
  return m && SKILL_NAME.test(m[2]) ? path.join(ws, ...SKILL_ROOTS[m[1]].dir, m[2]) : null;
}

/**
 * The skill folders in the workspace: { groups: [{ key, root, name, dir }], held: [{ key, root, name, reason }] }.
 * A folder that is itself a link is not a group: `alias` when it resolves to another
 * managed skill folder, `outside-root` otherwise. Names must match the exact entry.
 */
export function scanSkills(ws) {
  const groups = [];
  const held = [];
  const managed = new Set();
  const entries = [];
  for (const [root, { dir }] of Object.entries(SKILL_ROOTS)) {
    const base = path.join(ws, ...dir);
    let list = [];
    try {
      if (fs.lstatSync(base).isSymbolicLink()) {
        held.push({ key: `skill:${root}/*`, root, name: "*", reason: "outside-root" });
        continue;
      }
      list = fs.readdirSync(base, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const d of list) {
      if (!SKILL_NAME.test(d.name)) continue;
      const abs = path.join(base, d.name);
      entries.push({ root, name: d.name, abs, link: d.isSymbolicLink(), dir: d.isDirectory() });
      if (d.isDirectory() && !d.isSymbolicLink()) managed.add(physical(abs).toLowerCase());
    }
  }
  for (const e of entries) {
    const key = skillKey(e.root, e.name);
    if (e.link) {
      let target = null;
      try {
        target = fs.realpathSync.native(e.abs);
      } catch {
        /* dangling */
      }
      held.push({ key, root: e.root, name: e.name, reason: target && managed.has(target.toLowerCase()) ? "alias" : "outside-root" });
    } else if (e.dir) groups.push({ key, root: e.root, name: e.name, dir: e.abs });
  }
  return { groups, held };
}
