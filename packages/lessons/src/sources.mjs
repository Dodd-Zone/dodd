// `sources:` citations in the frontmatter of lessons and vault items: where a piece of
// knowledge came from, checkable later. The shape is borrowed from OKF v0.2 (path,
// line range, digest), without its tooling.
//
//   sources:
//     - missions/<m>/sessions/<s>/learnings.md                 a content path (relative to content/;
//                                                               meta/sessions/<s>/... the same)
//     - "vault/learnings/known-issues/README.md (KI-036)"      a path with a note after it
//     - "[[2026-06-12-mcamp-drip-delayed-node-not-firing]]"    a wiki-link
//     - https://example.com/spec                               a URL (shown, never fetched)
//     - "memory: feedback_x"                                   free text (shown, not checked)
//     - { path: <content path>, lines: "85-94", digest: "sha256:<hex>", note: <text> }

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const CONTENT_TOPS = ["missions", "meta", "intel", "vault", "labs", "inbox", "tasks", "projects", "ops-runs"];
const PATH_RE = new RegExp(`^(?:${CONTENT_TOPS.join("|")})/\\S+`);

function parseLines(v) {
  if (v === undefined || v === null || v === "") return null;
  const m = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(String(v).trim());
  if (!m) return "invalid";
  const a = Number(m[1]);
  const b = m[2] ? Number(m[2]) : a;
  return a >= 1 && b >= a ? [a, b] : "invalid";
}

/** Normalise a `sources` value into entries: { kind, value, lines, digest, note, raw }. */
export function parseSources(value) {
  if (!Array.isArray(value)) return [];
  return value.map((raw) => {
    if (typeof raw === "string") {
      const s = raw.trim();
      const link = /^\[\[([^\]|]+)(?:\|[^\]]*)?\]\]$/.exec(s);
      if (link) return { kind: "link", value: link[1].trim(), lines: null, digest: null, note: null, raw };
      if (/^https?:\/\//i.test(s)) return { kind: "url", value: s, lines: null, digest: null, note: null, raw };
      if (PATH_RE.test(s)) {
        const [p, ...rest] = s.split(/\s+/);
        const note = rest.join(" ").replace(/^\((.*)\)$/, "$1") || null;
        return { kind: "path", value: p, lines: null, digest: null, note, raw };
      }
      return { kind: "text", value: s, lines: null, digest: null, note: null, raw };
    }
    if (raw && typeof raw === "object") {
      const kind = raw.path ? "path" : raw.link ? "link" : raw.url ? "url" : "text";
      const value = String(raw.path ?? raw.link ?? raw.url ?? raw.note ?? "").replace(/^\[\[|\]\]$/g, "");
      const lines = parseLines(raw.lines);
      const digest = typeof raw.digest === "string" ? raw.digest.replace(/^sha256:/i, "").toLowerCase() : null;
      return { kind, value, lines, digest, note: typeof raw.note === "string" ? raw.note : null, raw };
    }
    return { kind: "text", value: String(raw), lines: null, digest: null, note: null, raw };
  });
}

export const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");

/**
 * Check one entry. `contentRoot` is <workspace>/content; `linkExists(name)` resolves
 * wiki-links (the dashboard passes its own name index; without one, links are not
 * checked). Returns { ok, problem, detail, file } with problem one of
 * missing | outside | out-of-range | changed | invalid | unresolved-link, or null.
 */
export function resolveSource(contentRoot, entry, { linkExists = null } = {}) {
  if (entry.kind === "url" || entry.kind === "text") return { ok: true, problem: null };
  if (entry.kind === "link") {
    if (!linkExists) return { ok: true, problem: null };
    return linkExists(entry.value) ? { ok: true, problem: null } : { ok: false, problem: "unresolved-link", detail: `[[${entry.value}]] matches no item` };
  }
  if (entry.lines === "invalid") return { ok: false, problem: "invalid", detail: `lines must be "N" or "N-M"` };
  const root = path.resolve(contentRoot);
  const file = path.resolve(root, entry.value);
  const rel = path.relative(root, file);
  if (rel.startsWith("..") || path.isAbsolute(rel)) return { ok: false, problem: "outside", detail: `${entry.value} is outside content/` };
  let buf;
  try {
    buf = fs.readFileSync(file);
  } catch {
    return { ok: false, problem: "missing", detail: `${entry.value} does not exist`, file };
  }
  if (entry.lines) {
    const count = buf.toString("utf8").split(/\r?\n/).length;
    if (entry.lines[1] > count) return { ok: false, problem: "out-of-range", detail: `lines ${entry.lines.join("-")} but the file has ${count}`, file };
  }
  if (entry.digest && sha256(buf) !== entry.digest) return { ok: false, problem: "changed", detail: `${entry.value} changed since it was cited`, file };
  return { ok: true, problem: null, file };
}

/** A ready-to-paste citation for a content file (with its digest, optional lines). */
export function citeEntry(contentRoot, relPath, lines = null) {
  const file = path.resolve(contentRoot, relPath);
  const entry = { path: relPath.replace(/\\/g, "/"), digest: `sha256:${sha256(fs.readFileSync(file))}` };
  if (lines) entry.lines = lines;
  return entry;
}
