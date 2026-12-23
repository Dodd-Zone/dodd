// Shareable outcomes: one short, redacted, tracked record per effect.
//
// Pending questions, full receipts and the answers' free text stay in private state
// (.dodd/, backed up by state-backup). A person who clones the workspace needs only the
// result: that a question was answered, withdrawn, or that a knowledge update or lesson
// proposal was settled. This module is that contract. Each owning store (decisions,
// knowledge updates, lessons) builds an outcome from its own durable effect and
// publishes it here; nothing else writes under content/outcomes/.
//
//   content/outcomes/<store>/<id>.md     one file per effect identity, plain Markdown
//
// The identity is the owning store's own id (a question id, an update id, a candidate id), so
// a retry maps to the same file; the file name is the id in lower case, so two ids that differ
// only by case (NTFS, APFS) cannot be two files. `seq` orders the states of one identity: the
// same bytes are a no-op, a higher seq replaces the file atomically, and anything else is a
// conflict that leaves the existing file untouched. Git keeps the history.
//
// Text is the risk: tracked outcomes can be shared. Every subject and summary is normalized
// (compatibility forms folded, invisible format characters removed), then masked (secrets,
// credential-named values, addresses, URLs with a password, absolute paths, long opaque
// tokens, this machine's identity and the private denylist's terms), then cut. Callers should
// still keep their own text short and free of private payload; this is the last line, not the
// only one.
//
// Writers do not lose an outcome they could not write: when the file cannot be written yet
// (no content/ folder, a disk error), a private marker under <state>/outcomes-pending/ keeps
// the intent, and `reconcileOutcomes` publishes the pending ones. Markers exist only for
// writes that were attempted, so reconcile never back-fills history.
//
// Plain ESM with no dependencies outside core-lib, so bare Node callers (CLIs, plugin
// hooks) can import it. Types: outcomes.d.mts. The owning store's writer lock serializes
// callers of one store; per identity, a short lock file orders replacements, and readers
// never see a partial file.
import {
  closeSync, copyFileSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync,
  renameSync, rmSync,
} from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { redactLocal } from "./redact-local.mjs";
import { replaceEmails } from "./linear-text.mjs";
import { isRedactionMark, replaceTokens } from "./token-shapes.mjs";
import { folderState } from "./state-layout.mjs";
import { writeWhole } from "./write-whole.mjs";

export const OUTCOME_SCHEMA = "dodd.outcome/1";
/** The owning stores that may publish. A new store needs a contract change here. */
export const OUTCOME_STORES = Object.freeze(["decision", "knowledge", "lesson"]);
/** Relative to the workspace root, always with forward slashes. */
export const OUTCOME_ROOT = "content/outcomes";
export const OUTCOME_LIMITS = Object.freeze({ id: 80, effect: 40, subject: 120, summary: 240 });
/** An outcome file is a few hundred bytes; anything larger is not one and is never read whole. */
export const OUTCOME_MAX_BYTES = 4096;

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const EFFECT_RE = /^[a-z][a-z0-9-]{0,39}$/;
// Names Windows reserves, with or without an extension.
const RESERVED_RE = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/;
const FIELDS = ["schema", "store", "id", "seq", "effect", "at", "subject", "summary"];
const TMP_STALE_MS = 10 * 60 * 1000;
const LOCK_STALE_MS = 30 * 1000;

// ---- masks -------------------------------------------------------------------------------
// Order matters: the specific shapes go first so the generic ones see what is left. The JWT and
// GitHub shapes come from token-shapes.mjs. Keep the others in step with @dodd/lessons secrets.mjs
// and ops/scripts/lib/leak-rules.mjs (core-lib cannot import either; the self-test masks one
// example of each token shape).
const PATH_END = "[^\\s`'\"|()\\[\\],;*]*";
const MASKS = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, "private-key"],
  [(s) => replaceTokens(s, (id) => `[redacted:${id}]`), "token"],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/g, "token-slack"],
  [/\bAKIA[0-9A-Z]{16}\b/g, "token-aws"],
  [/\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{8,}|\bwhsec_[A-Za-z0-9]{8,}/g, "token-stripe"],
  [/\bglpat-[A-Za-z0-9_-]{16,}/g, "token-gitlab"],
  [/\bnpm_[A-Za-z0-9]{30,}/g, "token-npm"],
  [/(?<!\d)\d{8,10}:[A-Za-z0-9_-]{30,}/g, "token-telegram"],
  [/\bAIza[0-9A-Za-z_-]{30,}/g, "token-google"],
  [/\bsk-(?:ant-)?[A-Za-z0-9_-]{20,}/g, "token-openai-anthropic"],
  [/\b(?:Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{8,}/gi, "authorization"],
  [(s, to) => replaceEmails(s, () => to), "email"],
  // A path is a leak on its own: a drive path, a UNC path, an absolute POSIX path of two or
  // more segments, or one under ~.
  [new RegExp(`(?<![\\w\\\\/:.-])[A-Za-z]:[\\\\/]+${PATH_END}`, "g"), "path"],
  [new RegExp(`(?<![\\w\\\\])\\\\\\\\[A-Za-z0-9._-]+\\\\${PATH_END}`, "g"), "path"],
  [new RegExp(`(?<![\\w.~:/-])\\/(?:[A-Za-z0-9._~@+-]+\\/)+[A-Za-z0-9._~@+-]*${PATH_END}`, "g"), "path"],
  [new RegExp(`(?<![\\w])~[\\\\/]${PATH_END}`, "g"), "path"],
  [new RegExp(`(?<![\\w.~:/-])\\/(?:etc|srv|var|opt|usr|tmp|home|root|mnt|media|Users|Volumes|private)(?![\\w-])${PATH_END}`, "g"), "path"],
];
// scheme://user:password@host: the userinfo goes, the rest of the address stays.
const URL_USERINFO_RE = /\b([a-z][a-z0-9+.-]{1,20}:\/\/)[^\s/@]+@/gi;
// A credential-named word followed by ":", "=", "is" or "was" and a value.
// The key may be quoted ("password": "x", 'token': 'x'); the value may follow a Bearer, Basic or Token word.
const KEY_VALUE_RE = /\b([A-Za-z_]*(?:token|secret|password|passwd|pwd|passphrase|api[_-]?key|apikey|authorization|credential|cookie)s?)(["']?)(\s*(?:[:=]|\bis\b|\bwas\b|\bare\b)\s*)(["']?)(?:(?:Bearer|Basic|Token)\s+)?([^\s"',;}{&]{3,})/gi;
// A long run of letters and digits (with at least one of each) is a token whatever its format.
const BLOB_RE = /(?<![\w+/=-])(?=[A-Za-z0-9_+/=-]*\d)(?=[A-Za-z0-9_+/=-]*[A-Za-z])[A-Za-z0-9_+/=-]{24,}(?![\w+/=-])/g;

let denyCache = null;
/** Terms of the private denylist (LEAK_SCAN_DENYLIST, one term per line, and the file named by LEAK_SCAN_DENYLIST_FILE). */
function denyTerms(env = process.env) {
  const key = `${env.LEAK_SCAN_DENYLIST ?? ""}\0${env.LEAK_SCAN_DENYLIST_FILE ?? ""}`;
  if (denyCache?.key === key) return denyCache.terms;
  let text = env.LEAK_SCAN_DENYLIST ?? "";
  if (env.LEAK_SCAN_DENYLIST_FILE) {
    try {
      text += `\n${readFileSync(env.LEAK_SCAN_DENYLIST_FILE, "utf8")}`;
    } catch {
      /* no file: no extra terms */
    }
  }
  const terms = text.split(/\r?\n/).map((t) => t.trim()).filter((t) => t.length >= 3 && !t.startsWith("#"))
    .map((t) => new RegExp(t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"));
  denyCache = { key, terms };
  return terms;
}

export class OutcomeError extends Error {
  /** @param {string} code @param {string} message */
  constructor(code, message) {
    super(message);
    this.name = "OutcomeError";
    this.code = code;
  }
}

/** Single line, normalized, masked, then cut to `max` characters. */
export function shortText(text, max) {
  let s = String(text ?? "").normalize("NFKC")
    // Invisible characters (zero-width space and joiners, BOM, bidi controls, variation selectors,
    // the combining grapheme joiner, Hangul fillers) can split a token so no mask matches it; controls and odd spaces become one space.
    .replace(/[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, "").replace(/[\u0000-\u001f\u007f-\u009f\u00a0\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim();
  s = s.replace(URL_USERINFO_RE, "$1[redacted:userinfo]@");
  for (const [re, id] of MASKS) {
    const to = id === "path" ? "[path]" : `[redacted:${id}]`;
    s = typeof re === "function" ? re(s, to) : s.replace(re, to);
  }
  s = s.replace(KEY_VALUE_RE, (all, key, keyQuote, sep, quote, value) => ((value.startsWith("[redacted") && isRedactionMark(value)) || value === "[path]" ? all : `${key}${keyQuote}${sep}${quote}[redacted]`));
  s = s.replace(BLOB_RE, "[redacted:token]");
  for (const re of denyTerms()) s = s.replace(re, "[redacted:term]");
  s = redactLocal(s);
  const chars = Array.from(s);
  return chars.length > max ? `${chars.slice(0, max - 1).join("").trimEnd()}…` : s;
}

/**
 * A validated outcome from the owning store's effect. `id` and `effect` must already be
 * well formed (they are identities, not text); `subject` and `summary` are masked and
 * bounded. Throws OutcomeError.
 */
export function buildOutcome(input) {
  const o = input ?? {};
  if (!OUTCOME_STORES.includes(o.store)) throw new OutcomeError("store", `unknown outcome store: ${String(o.store)}`);
  if (typeof o.id !== "string" || !ID_RE.test(o.id) || o.id.endsWith(".") || RESERVED_RE.test(o.id)) {
    throw new OutcomeError("id", "outcome id must be a plain file-safe name (letters, digits, . _ -, up to 80)");
  }
  if (!Number.isSafeInteger(o.seq) || o.seq < 0) throw new OutcomeError("seq", "outcome seq must be a non-negative integer");
  if (typeof o.effect !== "string" || !EFFECT_RE.test(o.effect)) throw new OutcomeError("effect", "outcome effect must be a short lowercase word");
  const at = typeof o.at === "string" ? o.at : o.at instanceof Date ? o.at.toISOString() : "";
  if (!ISO_RE.test(at)) throw new OutcomeError("at", "outcome time must be an ISO UTC timestamp");
  const subject = shortText(o.subject, OUTCOME_LIMITS.subject);
  const summary = shortText(o.summary, OUTCOME_LIMITS.summary);
  if (!subject || !summary) throw new OutcomeError("text", "outcome needs a subject and a summary");
  return { schema: OUTCOME_SCHEMA, store: o.store, id: o.id, seq: o.seq, effect: o.effect, at, subject, summary };
}

/** The exact bytes written: frontmatter of JSON-quoted values (valid YAML), then the summary. */
export function renderOutcome(outcome) {
  const lines = FIELDS.map((k) => `${k}: ${JSON.stringify(outcome[k])}`);
  return `---\n${lines.join("\n")}\n---\n\n${outcome.summary}\n`;
}

/** The outcome in a file's text, or null when it is not a well-formed outcome of this schema. */
export function parseOutcome(text) {
  const m = /^---\n((?:[a-z]+: .*\n){8})---\n/.exec(String(text ?? "").replace(/\r\n/g, "\n"));
  if (!m) return null;
  const raw = {};
  for (const line of m[1].trimEnd().split("\n")) {
    const i = line.indexOf(": ");
    try {
      raw[line.slice(0, i)] = JSON.parse(line.slice(i + 2));
    } catch {
      return null;
    }
  }
  if (FIELDS.some((k, n) => Object.keys(raw)[n] !== k) || raw.schema !== OUTCOME_SCHEMA) return null;
  try {
    return buildOutcome(raw);
  } catch {
    return null;
  }
}

/** The file name of an identity: the id in lower case. */
export const outcomeFile = (id) => `${String(id).toLowerCase()}.md`;

/** Workspace-relative path of an outcome's file. */
export function outcomePath(store, id) {
  if (!OUTCOME_STORES.includes(store) || typeof id !== "string" || !ID_RE.test(id)) throw new OutcomeError("id", "not an outcome identity");
  return `${OUTCOME_ROOT}/${store}/${outcomeFile(id)}`;
}

// ---- file system -------------------------------------------------------------------------
/** The folder for a store, created when missing; null when content/ is absent or any of
 *  content, outcomes or the store folder is a link or a file. Never follows a link. */
function storeDir(workspaceRoot, store) {
  const parts = ["content", "outcomes", store];
  let dir = workspaceRoot;
  for (const [n, part] of parts.entries()) {
    dir = join(dir, part);
    let st = null;
    try {
      st = lstatSync(dir);
    } catch (e) {
      if (e?.code !== "ENOENT") return null;
    }
    if (!st) {
      if (n === 0) return null; // no content/: not a workspace to write into
      try {
        mkdirSync(dir);
      } catch (e) {
        if (e?.code !== "EEXIST") return null;
      }
      st = lstatSync(dir);
    }
    if (st.isSymbolicLink() || !st.isDirectory()) return null;
    // Temp files of an interrupted write must never be committed with the content.
    if (n === 1) writeIgnore(dir);
  }
  return dir;
}

/**
 * Read-only walk to content/outcomes/<store> that never follows a link: { state: "ok", dir },
 * { state: "absent" } when a part is missing, or { state: "invalid" } when content, outcomes or the
 * store folder is a link or not a folder (a linked parent is not read through).
 */
export function storeFolder(workspaceRoot, store) {
  let dir = workspaceRoot;
  for (const part of ["content", "outcomes", store]) {
    dir = join(dir, part);
    let st;
    try {
      st = lstatSync(dir);
    } catch (e) {
      return { state: e?.code === "ENOENT" ? "absent" : "invalid" };
    }
    if (st.isSymbolicLink() || !st.isDirectory()) return { state: "invalid" };
  }
  return { state: "ok", dir };
}

function writeIgnore(dir) {
  try {
    const fd = openSync(join(dir, ".gitignore"), "wx", 0o666);
    try {
      writeWhole(fd, "# Temp and lock files of an interrupted outcome write.\n.*.tmp\n");
    } finally {
      closeSync(fd);
    }
  } catch {
    /* already there, or not writable: the write below will say */
  }
}

/** The text of a regular file of at most OUTCOME_MAX_BYTES, or null when absent. Links, other
 *  types and larger files read as `false` (not an outcome), and are never followed or read whole. */
function readSmall(file) {
  let st;
  try {
    st = lstatSync(file);
  } catch (e) {
    if (e?.code === "ENOENT") return null;
    throw e;
  }
  if (!st.isFile() || st.size > OUTCOME_MAX_BYTES) return false;
  return readFileSync(file, "utf8");
}

const RETRYABLE = new Set(["EPERM", "EBUSY", "EACCES"]);
function sleepMs(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}
function writeTemp(dir, text) {
  const tmp = join(dir, `.${randomBytes(6).toString("hex")}.tmp`);
  const fd = openSync(tmp, "wx", 0o666);
  let whole = false;
  try {
    writeWhole(fd, text);
    fsyncSync(fd);
    whole = true;
  } finally {
    closeSync(fd);
    if (!whole) rmSync(tmp, { force: true });
  }
  return tmp;
}

/** Remove temp and lock files an interrupted writer left behind (older than a few minutes). */
function sweep(dir) {
  const now = Date.now();
  let names = [];
  try {
    names = readdirSync(dir).filter((n) => n.startsWith(".") && n.endsWith(".tmp"));
  } catch {
    return;
  }
  for (const name of names) {
    try {
      if (now - lstatSync(join(dir, name)).mtimeMs > TMP_STALE_MS) rmSync(join(dir, name), { force: true });
    } catch {
      /* gone already */
    }
  }
}

/** Create `file` only if it does not exist: true when created, false when it was there. */
function createExclusive(dir, file, text) {
  const tmp = writeTemp(dir, text);
  try {
    try {
      linkSync(tmp, file);
      return true;
    } catch (e) {
      if (e?.code === "EEXIST") return false;
      // Any other refusal (EPERM, ENOSYS, EXDEV, ENOTSUP, EISDIR on FAT and exFAT, ...) means this file
      // system cannot hard-link: fall back to an exclusive copy.
    }
    // No hard links on this file system: copy with an exclusive-create flag. A crash can leave a
    // torn file here; the next publish finds that it is a prefix of its own bytes and replaces it.
    try {
      copyFileSync(tmp, file, 1 /* COPYFILE_EXCL */);
      syncFile(file);
      return true;
    } catch (e) {
      if (e?.code === "EEXIST") return false;
      throw e;
    }
  } finally {
    rmSync(tmp, { force: true });
  }
}

function syncFile(file) {
  try {
    const fd = openSync(file, "r+");
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  } catch {
    /* durability is best effort on a file system that will not sync */
  }
}

function replaceAtomic(dir, file, text) {
  const tmp = writeTemp(dir, text);
  try {
    for (let attempt = 0; ; attempt++) {
      try {
        renameSync(tmp, file);
        return;
      } catch (e) {
        if (!RETRYABLE.has(e?.code) || attempt >= 8) throw e;
        sleepMs(25 * (attempt + 1));
      }
    }
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

/** Run `fn` holding the identity's lock file (exclusive create; a lock older than 30 s is stale). */
function withIdLock(dir, id, fn) {
  const lock = join(dir, `.${outcomeFile(id)}.lock.tmp`);
  const deadline = Date.now() + 3000;
  for (;;) {
    try {
      const fd = openSync(lock, "wx", 0o666);
      closeSync(fd);
      break;
    } catch (e) {
      if (e?.code !== "EEXIST") throw e;
      try {
        if (Date.now() - lstatSync(lock).mtimeMs > LOCK_STALE_MS) rmSync(lock, { force: true });
      } catch {
        /* released meanwhile */
      }
      if (Date.now() > deadline) {
        const busy = new Error("outcome busy");
        busy.code = "EBUSY";
        throw busy;
      }
      sleepMs(15);
    }
  }
  try {
    return fn();
  } finally {
    rmSync(lock, { force: true });
  }
}

// ---- pending markers ---------------------------------------------------------------------
function stateDirOf(workspaceRoot) {
  const dir = join(workspaceRoot, ".dodd");
  try {
    return lstatSync(dir).isDirectory() ? dir : null;
  } catch {
    return null;
  }
}
const markerFile = (state, store, id) => join(state, "outcomes-pending", store, `${outcomeFile(id)}.json`);
function setMarker(workspaceRoot, outcome) {
  const state = stateDirOf(workspaceRoot);
  if (!state) return;
  try {
    const dir = join(state, "outcomes-pending", outcome.store);
    mkdirSync(dir, { recursive: true });
    const tmp = writeTemp(dir, `${JSON.stringify(outcome)}\n`);
    renameSync(tmp, markerFile(state, outcome.store, outcome.id));
  } catch {
    /* a marker is a safety net: the caller already has the result */
  }
}
function clearMarker(workspaceRoot, outcome) {
  const state = stateDirOf(workspaceRoot);
  if (state) rmSync(markerFile(state, outcome.store, outcome.id), { force: true });
}

/**
 * Publish an outcome (built by buildOutcome). Returns { status, path } where status is
 *   created      a new file
 *   same         identical bytes already there: nothing written (a retry)
 *   updated      a higher seq replaced the file
 *   conflict     a different outcome at the same or a higher seq, or a file that is not one: kept
 *   unavailable  no content/ folder, or a link or file where a folder should be: nothing written
 *   failed       the file system refused or the identity was busy (`code` carries the error code)
 * It never throws for file-system trouble: the owning effect is already durable. When the file
 * could not be written (unavailable or failed) a private marker keeps the intent for
 * `reconcileOutcomes`; the marker is cleared as soon as the outcome is settled.
 * `hooks.beforeCreate(file)` runs between finding the name free and creating it (a test seam).
 */
export function publishOutcome(workspaceRoot, outcome, hooks = {}) {
  const built = buildOutcome(outcome);
  const path = outcomePath(built.store, built.id);
  const text = renderOutcome(built);
  const result = attempt(workspaceRoot, built, text, path, hooks);
  if (result.status === "unavailable" || result.status === "failed") setMarker(workspaceRoot, built);
  else clearMarker(workspaceRoot, built);
  return result;
}

function attempt(workspaceRoot, outcome, text, path, hooks) {
  try {
    const dir = storeDir(workspaceRoot, outcome.store);
    if (!dir) return { status: "unavailable", path };
    sweep(dir);
    const file = join(dir, outcomeFile(outcome.id));
    for (let round = 0; round < 3; round++) {
      const existing = readSmall(file);
      if (existing === null) {
        hooks.beforeCreate?.(file); // test seam: another writer may take the name right here
        if (createExclusive(dir, file, text)) return { status: "created", path };
        continue; // another writer won the name: compare with theirs
      }
      if (existing === false) return { status: "conflict", path }; // a link, a folder or a large file
      const same = existing.replace(/\r\n/g, "\n");
      if (same === text) return { status: "same", path };
      const found = parseOutcome(existing);
      // A torn copy of this very text (a crash on a file system without hard links) is ours to finish.
      if (!found && text.startsWith(same)) {
        replaceAtomic(dir, file, text);
        return { status: "updated", path };
      }
      if (!found || found.seq >= outcome.seq) return { status: "conflict", path };
      return withIdLock(dir, outcome.id, () => {
        // Under the lock, look again: another writer may have replaced it with a higher seq.
        const latest = readSmall(file);
        const now = typeof latest === "string" ? parseOutcome(latest) : null;
        if (!now || now.seq >= outcome.seq) {
          return { status: typeof latest === "string" && latest.replace(/\r\n/g, "\n") === text ? "same" : "conflict", path };
        }
        replaceAtomic(dir, file, text);
        return { status: "updated", path };
      });
    }
    return { status: "conflict", path };
  } catch (e) {
    return { status: "failed", path, code: String(e?.code ?? "error") };
  }
}

/** What the tracked tree says about an identity: { state: "absent" | "present" | "invalid", outcome? }. */
export function readOutcome(workspaceRoot, store, id) {
  outcomePath(store, id); // validates the identity
  const folder = storeFolder(workspaceRoot, store);
  if (folder.state !== "ok") return { state: folder.state === "absent" ? "absent" : "invalid" };
  const file = join(folder.dir, outcomeFile(id));
  let text;
  try {
    text = readSmall(file);
  } catch {
    return { state: "invalid" };
  }
  if (text === null) return { state: "absent" };
  const outcome = text === false ? null : parseOutcome(text);
  return outcome ? { state: "present", outcome } : { state: "invalid" };
}

/** The identities whose outcome is waiting in private state: [{ store, id }]. */
export function pendingOutcomes(workspaceRoot) {
  const state = stateDirOf(workspaceRoot);
  const out = [];
  if (!state) return out;
  for (const store of OUTCOME_STORES) {
    let names = [];
    try {
      names = readdirSync(join(state, "outcomes-pending", store)).filter((n) => n.endsWith(".md.json")).sort();
    } catch {
      continue;
    }
    for (const name of names) out.push({ store, file: name, id: name.slice(0, -8) });
  }
  return out;
}

/**
 * Publish every pending outcome again. Only intents that were recorded because a write could
 * not complete are here, so this never creates an outcome for an effect nobody tried to publish.
 * Returns { pending, settled, remaining } (counts).
 */
export function reconcileOutcomes(workspaceRoot) {
  const state = stateDirOf(workspaceRoot);
  const list = pendingOutcomes(workspaceRoot);
  let settled = 0;
  for (const { store, file } of list) {
    let outcome;
    try {
      outcome = buildOutcome(JSON.parse(readFileSync(join(state, "outcomes-pending", store, file), "utf8")));
    } catch {
      continue; // a marker that does not parse stays for review
    }
    const r = publishOutcome(workspaceRoot, outcome);
    if (r.status !== "unavailable" && r.status !== "failed") settled += 1;
  }
  return { pending: list.length, settled, remaining: pendingOutcomes(workspaceRoot).length };
}

/** Outcome files parsed per store; the listing, and so each store's state and file count, is never limited. */
const INVENTORY_PER_STORE = 2000;

/**
 * What a clone of the workspace shows, read-only. Per store: `state` is "absent" (no folder),
 * "invalid" (a file, a link or something else where the folder belongs), "empty" (a folder with no
 * outcome file) or "present", from the folder's listing alone. `files` counts the .md files,
 * `count` the ones that are well-formed outcomes of that store and named for their identity,
 * `invalid` the ones that are not, `unchecked` the ones past the per-store read limit.
 * `truncated` is true when any store had unchecked files. A link is never followed, and no file
 * larger than OUTCOME_MAX_BYTES is read.
 */
export function inventoryOutcomes(workspaceRoot) {
  const stores = {};
  let total = 0;
  let invalid = 0;
  let unchecked = 0;
  for (const store of OUTCOME_STORES) {
    // Parent-aware: a linked content or outcomes folder is never read through.
    const folder = storeFolder(workspaceRoot, store);
    const dir = folder.state === "ok" ? folder.dir : null;
    const listing = dir ? folderState(dir, (n) => n.endsWith(".md")) : folder.state;
    let names = [];
    if (dir && listing === "present") {
      try {
        names = readdirSync(dir).filter((n) => n.endsWith(".md")).sort();
      } catch {
        names = [];
      }
    }
    let count = 0;
    let bad = 0;
    const checked = names.slice(0, INVENTORY_PER_STORE);
    for (const name of checked) {
      const id = name.slice(0, -3);
      let found = { state: "invalid" };
      try {
        found = ID_RE.test(id) ? readOutcome(workspaceRoot, store, id) : found;
      } catch {
        /* unreadable counts as invalid */
      }
      if (found.state === "present" && found.outcome.store === store && outcomeFile(found.outcome.id) === name) count += 1;
      else bad += 1;
    }
    const left = names.length - checked.length;
    stores[store] = { state: listing, files: names.length, count, invalid: bad, unchecked: left };
    total += count;
    invalid += bad;
    unchecked += left;
  }
  const states = Object.values(stores).map((x) => x.state);
  const state = states.includes("present") ? "present" : states.includes("invalid") ? "invalid" : states.includes("empty") ? "empty" : "absent";
  return { state, total, invalid, unchecked, truncated: unchecked > 0, stores };
}
