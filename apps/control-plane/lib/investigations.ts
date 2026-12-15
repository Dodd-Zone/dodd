import "server-only";

// Investigations workbench data tier.
//
// The markdown README under content/vault/investigations/<slug>/ is the single
// source of truth, triage included: `status`, `pinned`, `last_reviewed` and
// `linked` are frontmatter fields, so an investigation's whole state travels
// with its file and can be edited in VS Code or from the dashboard.
//
// Triage used to live in a side store, content/vault/investigations/_triage.json.
// It is still read, but only for a slug whose frontmatter has no `status`, so
// nothing changes for existing data until ops/scripts/migrate-investigation-triage.mjs
// has moved those rows into the READMEs (and renamed the file out of the way).
//
// Writes edit only the triage keys in the frontmatter text and leave every other
// byte of the file alone (see setFrontmatterKeys). Server-only: this module reads
// and writes the filesystem and pulls in the markdown render pipeline.

import fs from "node:fs";
import path from "node:path";
import { parseFrontmatter, stringifyFrontmatter } from "@/lib/frontmatter.mjs";
import { writeFileAtomic } from "@dodd/core-lib";
import { patchFrontmatter } from "@dodd/core-lib/frontmatter";
import { renderMarkdown } from "@/lib/markdown";

import { CONTENT_ROOT } from "./config";
import { extractDateFromName, normalizeDate, deriveCard } from "./fs-utils";
import { invalidateLinkCache, resolveWikiLink } from "./links"; // also registers the [[wiki-link]] marked extension
import { buildRenderExtras } from "./render-extras";
import type { RenderExtras } from "./render-extras";
import { makeLogger } from "./logger";
import { investigationHref } from "./investigation-routes";

const log = makeLogger("investigations");

const INVESTIGATIONS_DIR = path.join(CONTENT_ROOT, "vault", "investigations");
const LEGACY_TRIAGE_FILE = path.join(INVESTIGATIONS_DIR, "_triage.json");

// ---------- Types ----------

export type TriageStatus = "open" | "active" | "resolved";

// The effective triage state of one investigation.
export interface InvestigationTriage {
  status: TriageStatus;
  pinned: boolean;
  lastReviewed: string | null;
  linked: string[];
  // When the README last changed (ISO). Kept for response-shape compatibility;
  // nothing stamps it, the file's mtime is the honest answer.
  updated: string;
}

// The legacy side store: slug -> triage row.
export type TriageStore = Record<string, InvestigationTriage>;

// A partial triage update (POST body).
export interface TriagePatch {
  status?: TriageStatus;
  pinned?: boolean;
  lastReviewed?: string | null;
  linked?: string[];
}

// A list row: frontmatter + parsed markdown signals + effective triage.
export interface InvestigationRow {
  slug: string;
  id: string; // logical id: vault/investigations/<slug>/README.md
  title: string;
  symptom: string;
  candidateCount: number;
  evidenceCount: number;
  mdStatus: string | null; // the raw status word from the README frontmatter (if any)
  date: string;
  mtime: number;
  pinned: boolean;
  triage: InvestigationTriage;
}

// Where `superseded_by` points, resolved to something the UI can link to.
export interface SupersededTarget {
  raw: string;
  label: string;
  kind: "investigation" | "library" | "unresolved";
  slug: string | null; // set when kind is "investigation"
  href: string | null;
}

// One investigation's full detail: the row + rendered HTML body + render extras.
export interface InvestigationDetail extends InvestigationRow {
  frontmatter: Record<string, unknown>;
  html: string;
  relPath: string;
  absPath: string; // absolute path for the "Edit in VS Code" deep link
  extras: RenderExtras;
  supersededBy: SupersededTarget | null;
  // True while the status still comes from _triage.json (README has no status yet).
  legacyTriage: boolean;
}

// ---------- Status words ----------

// Frontmatter status words people actually write, mapped onto the three
// triage states. Anything unlisted stays "open": an unknown word is not
// evidence the investigation is finished.
const MD_STATUS: Record<string, TriageStatus> = {
  open: "open",
  new: "open",
  draft: "open",
  active: "active",
  "in-progress": "active",
  "in progress": "active",
  investigating: "active",
  wip: "active",
  resolved: "resolved",
  complete: "resolved",
  completed: "resolved",
  done: "resolved",
  verified: "resolved",
  fixed: "resolved",
  closed: "resolved",
};

function mapStatusWord(word: string): TriageStatus {
  return MD_STATUS[word.trim().toLowerCase()] ?? "open";
}

// The frontmatter status word, or null when the README has none. A non-string
// value (a YAML boolean, say) is treated as no status rather than guessed at.
function statusWord(data: Record<string, unknown>): string | null {
  const s = data.status;
  return typeof s === "string" && s.trim() ? s.trim() : null;
}

const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

// js-yaml turns an unquoted timestamp into a Date; the API speaks ISO strings.
function toIsoOrNull(v: unknown): string | null {
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v.toISOString();
  if (typeof v === "string" && v.trim()) return v.trim();
  return null;
}

function toStringList(v: unknown): string[] {
  if (Array.isArray(v)) return v.filter((x) => x != null && x !== "").map((x) => String(x).trim()).filter(Boolean);
  if (typeof v === "string" && v.trim()) return [v.trim()];
  return [];
}

// ---------- Legacy side store (read-only fallback) ----------

// The whole legacy store. Missing file -> {}: once migrated it is renamed away.
export function readAllTriage(): TriageStore {
  if (!fs.existsSync(LEGACY_TRIAGE_FILE)) return {};
  try {
    const parsed = JSON.parse(fs.readFileSync(LEGACY_TRIAGE_FILE, "utf8")) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as TriageStore) : {};
  } catch (err) {
    log.error("failed to parse _triage.json", { error: (err as Error).message });
    return {};
  }
}

// Effective triage from the frontmatter. A README with a `status` ignores the
// legacy row entirely. Without one, each field comes from the frontmatter when
// its key is present, else from the legacy row, else the default: resolving
// field by field means pinning a not-yet-migrated item sticks even though its
// status still comes from the legacy row.
function effectiveTriage(
  data: Record<string, unknown>,
  legacyRow: InvestigationTriage | undefined,
  mtimeMs: number,
): { triage: InvestigationTriage; legacy: boolean } {
  const word = statusWord(data);
  const fallback = word === null ? legacyRow : undefined;
  return {
    triage: {
      status: word !== null ? mapStatusWord(word) : (fallback?.status ?? "open"),
      pinned: has(data, "pinned") ? data.pinned === true : (fallback?.pinned ?? false),
      lastReviewed: has(data, "last_reviewed") ? toIsoOrNull(data.last_reviewed) : (fallback?.lastReviewed ?? null),
      linked: has(data, "linked") ? toStringList(data.linked) : (fallback?.linked ?? []),
      updated: mtimeMs ? new Date(mtimeMs).toISOString() : "",
    },
    legacy: !!fallback,
  };
}

// ---------- Frontmatter writing ----------

const sameValue = (a: unknown, b: unknown) =>
  JSON.stringify(a instanceof Date ? a.toISOString() : a) === JSON.stringify(b instanceof Date ? b.toISOString() : b);

// Apply `updates` to a README's frontmatter. The text edit is checked by parsing
// the result back: the updated keys must hold their new values, every other key
// and the body must be unchanged. If the YAML was laid out in a way the text edit
// misread, fall back to a full gray-matter re-serialise, which keeps every value
// (if not every key's formatting) rather than writing a broken file.
function rewriteFrontmatter(raw: string, updates: Record<string, unknown>): string {
  const before = parseFrontmatter(raw);
  const out = patchFrontmatter(raw, updates);
  try {
    const after = parseFrontmatter(out);
    const data = after.data as Record<string, unknown>;
    const prev = before.data as Record<string, unknown>;
    const keysOk =
      Object.entries(updates).every(([k, v]) => sameValue(data[k], v)) &&
      Object.keys(prev).every((k) => has(updates, k) || sameValue(data[k], prev[k]));
    const bodyOk = after.content.replace(/^\r?\n/, "") === before.content.replace(/^\r?\n/, "");
    if (keysOk && bodyOk) return out;
  } catch {
    // fall through to the full re-serialise
  }
  log.warn("frontmatter text edit did not round-trip; re-serialising the block");
  const data: Record<string, unknown> = { ...(before.data as Record<string, unknown>), ...updates };
  // js-yaml would otherwise write a date-only value back as a full ISO timestamp.
  for (const k of Object.keys(data)) {
    const v = data[k];
    if (v instanceof Date && v.toISOString().endsWith("T00:00:00.000Z")) data[k] = v.toISOString().slice(0, 10);
  }
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  const full = stringifyFrontmatter(before.content, data);
  return eol === "\n" ? full : full.replace(/\r?\n/g, "\r\n");
}

// Apply a triage patch to the slug's README frontmatter and return the
// effective triage read back from disk. Only the keys in the patch are touched,
// and a status that already maps to the requested state keeps its word (setting
// "resolved" on a `status: complete` README leaves it alone). A default value
// (unpinned, no review date, no links) is not added to a README that never had
// the key, so the frontmatter stays as small as its author left it.
export function writeTriage(slug: string, patch: TriagePatch): InvestigationTriage {
  if (!SLUG_RE.test(slug)) throw new Error(`invalid investigation slug: ${slug}`);
  const absPath = path.join(INVESTIGATIONS_DIR, slug, "README.md");
  const raw = fs.readFileSync(absPath, "utf8");
  const data = parseFrontmatter(raw).data as Record<string, unknown>;

  const updates: Record<string, unknown> = {};
  const put = (key: string, value: unknown, isDefault: boolean) => {
    if (isDefault && !has(data, key)) return;
    updates[key] = value;
  };
  if (patch.status !== undefined) {
    const word = statusWord(data);
    if (word === null || mapStatusWord(word) !== patch.status) updates.status = patch.status;
  }
  if (patch.pinned !== undefined) put("pinned", patch.pinned, patch.pinned === false);
  if (patch.lastReviewed !== undefined) put("last_reviewed", patch.lastReviewed, patch.lastReviewed === null);
  if (patch.linked !== undefined) put("linked", patch.linked, patch.linked.length === 0);

  if (Object.keys(updates).length > 0) {
    writeFileAtomic(absPath, rewriteFrontmatter(raw, updates));
    invalidateLinkCache();
    log.info(`triage written to frontmatter for ${slug}`, { keys: Object.keys(updates) });
  }
  const parsed = readInvestigationFolder(slug);
  if (!parsed) throw new Error(`investigation vanished during write: ${slug}`);
  return effectiveTriage(parsed.frontmatter, readAllTriage()[slug], parsed.row.mtime).triage;
}

// ---------- Markdown signal parsing ----------

// First non-empty content line under a given "## <Heading>" section (case-insensitive).
function sectionFirstLine(content: string, heading: string): string {
  const lines = content.split("\n");
  const re = new RegExp(`^##\\s+${heading}\\s*$`, "i");
  let i = 0;
  while (i < lines.length && !re.test(lines[i].trim())) i++;
  if (i >= lines.length) return "";
  i++; // move past the heading
  while (i < lines.length) {
    const t = lines[i].trim();
    if (t === "") { i++; continue; }
    if (t.startsWith("#")) break; // next section before any prose
    // Strip a leading blockquote marker / list bullet for a clean one-liner.
    return t.replace(/^>\s?/, "").replace(/^[-*]\s+/, "").trim();
  }
  return "";
}

// Count list items ("- ", "* ", or numbered "1. " / "1) ") inside a "## <Heading>" section, stopping at
// the next "## " heading. Template placeholders ("- A —", "- ") still count as
// rows; that mirrors the at-a-glance feel of the workbench list.
function sectionBulletCount(content: string, heading: string): number {
  const lines = content.split("\n");
  const re = new RegExp(`^##\\s+${heading}\\s*$`, "i");
  let i = 0;
  while (i < lines.length && !re.test(lines[i].trim())) i++;
  if (i >= lines.length) return 0;
  i++;
  let count = 0;
  while (i < lines.length) {
    const t = lines[i].trim();
    if (/^##\s+/.test(t)) break;
    if (/^(?:[-*]|\d+[.)])\s+\S/.test(t)) count++;
    i++;
  }
  return count;
}

// ---------- Discovery ----------

// A slug is one folder name. Rejecting separators and dot-leading names keeps a
// crafted route param or `superseded_by` value from reaching outside the folder.
const SLUG_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

// One discovered investigation folder -> parsed README fields. Null if no README
// or unreadable. `_triage.json` is a file (not a folder) so it never appears here.
function readInvestigationFolder(slug: string): {
  row: Omit<InvestigationRow, "pinned" | "triage">;
  frontmatter: Record<string, unknown>;
  content: string;
  absPath: string;
} | null {
  if (!SLUG_RE.test(slug)) return null;
  const absPath = path.join(INVESTIGATIONS_DIR, slug, "README.md");
  if (!fs.existsSync(absPath)) return null;
  let raw: string;
  try {
    raw = fs.readFileSync(absPath, "utf8");
  } catch {
    return null;
  }
  let data: Record<string, unknown> = {};
  let content = raw;
  try {
    const parsed = parseFrontmatter(raw);
    data = (parsed.data as Record<string, unknown>) || {};
    content = parsed.content || "";
  } catch (err) {
    log.warn(`frontmatter parse failed for ${slug}`, { error: (err as Error).message });
  }
  // deriveCard's H1 pattern cannot match across the trailing carriage return of
  // a CRLF line, so such a README would lose its title and fall back to the slug.
  const card = deriveCard(content.replace(/\r\n/g, "\n"));
  const stat = fs.statSync(absPath);
  const symptom = sectionFirstLine(content, "Symptom") || card.lead || "";
  const id = ["vault", "investigations", slug, "README.md"].join("/");
  return {
    row: {
      slug,
      id,
      title: (data.title as string) || card.h1 || slug,
      symptom,
      candidateCount: sectionBulletCount(content, "Candidate causes"),
      evidenceCount: sectionBulletCount(content, "Evidence"),
      mdStatus: statusWord(data),
      date: normalizeDate(data.date) || normalizeDate(data.started) || extractDateFromName(slug),
      mtime: stat.mtimeMs,
    },
    frontmatter: data,
    content,
    absPath,
  };
}

// Resolve a `superseded_by` value (a [[wiki-link]], an investigation slug, or a
// Library item id) to a link. An investigation folder wins, so a newer
// investigation opens in this workbench; anything else goes to the Library.
function resolveSuperseded(value: unknown): SupersededTarget | null {
  const first = Array.isArray(value) ? value.find((v) => typeof v === "string") : value;
  if (typeof first !== "string" || !first.trim()) return null;
  const raw = first.trim();
  const target = raw.replace(/^\[\[/, "").replace(/\]\]$/, "").split("|")[0].split("#")[0].trim();
  const asInvestigation = target.match(/^(?:vault\/investigations\/)?([^/]+?)(?:\/README\.md)?$/);
  if (asInvestigation) {
    const folder = readInvestigationFolder(asInvestigation[1]);
    if (folder) {
      return {
        raw,
        label: folder.row.title,
        kind: "investigation",
        slug: folder.row.slug,
        href: investigationHref(folder.row.slug),
      };
    }
  }
  const item = resolveWikiLink(target);
  if (item) {
    return { raw, label: item.title || item.id, kind: "library", slug: null, href: `/library?item=${encodeURIComponent(item.id)}` };
  }
  // An id with a path is still worth trying in the Library; a bare unknown name
  // (or a path climbing out with "..") is not.
  if (target.includes("/") && !target.split("/").includes("..")) {
    return { raw, label: target, kind: "library", slug: null, href: `/library?item=${encodeURIComponent(target)}` };
  }
  return { raw, label: target, kind: "unresolved", slug: null, href: null };
}

// List every investigation folder under content/vault/investigations/ with its
// effective triage, sorted pinned-first then most-recent.
export function listInvestigations(): InvestigationRow[] {
  if (!fs.existsSync(INVESTIGATIONS_DIR)) return [];
  const legacy = readAllTriage();
  const out: InvestigationRow[] = [];
  for (const entry of fs.readdirSync(INVESTIGATIONS_DIR, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (entry.name === "_template" || entry.name.startsWith(".")) continue;
    const parsed = readInvestigationFolder(entry.name);
    if (!parsed) continue;
    const { triage } = effectiveTriage(parsed.frontmatter, legacy[entry.name], parsed.row.mtime);
    out.push({ ...parsed.row, pinned: triage.pinned, triage });
  }
  out.sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    const d = (b.date || "").localeCompare(a.date || "");
    if (d !== 0) return d;
    return b.mtime - a.mtime;
  });
  return out;
}

// One investigation's full detail (row + triage + rendered HTML body). Returns
// null for an unknown slug (drives the route 404). Uses the same render pipeline
// as /api/items/render so the workbench prose matches the Library reader exactly.
export function oneInvestigation(slug: string): InvestigationDetail | null {
  const parsed = readInvestigationFolder(slug);
  if (!parsed) return null;
  const { triage, legacy } = effectiveTriage(parsed.frontmatter, readAllTriage()[slug], parsed.row.mtime);
  return {
    ...parsed.row,
    pinned: triage.pinned,
    triage,
    frontmatter: parsed.frontmatter,
    html: renderMarkdown(parsed.content),
    relPath: parsed.row.id,
    absPath: parsed.absPath,
    extras: buildRenderExtras(parsed.row.id),
    supersededBy: resolveSuperseded(parsed.frontmatter.superseded_by),
    legacyTriage: legacy,
  };
}

// True when the slug names an investigation folder with a README.
export function investigationExists(slug: string): boolean {
  return SLUG_RE.test(slug) && fs.existsSync(path.join(INVESTIGATIONS_DIR, slug, "README.md"));
}
