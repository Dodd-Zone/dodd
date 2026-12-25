import fs from "node:fs";
import path from "node:path";
import { CONTENT_ROOT, OPS_RUNS_DIR, ROOT, itemRoot, isUnderAllowedRoot } from "./config";
import { externalModuleRoots, resolveExternalItem } from "./pack-roots";

// Card preview extracted from a markdown body: the first H1 and a lead paragraph.
export interface Card {
  h1: string | null;
  lead: string | null;
}

export function walkMarkdown(dir: string, acc: string[] = []): string[] {
  if (!fs.existsSync(dir)) return acc;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) walkMarkdown(p, acc);
    else if (entry.isFile() && entry.name.endsWith(".md")) acc.push(p);
  }
  return acc;
}

export function extractDateFromName(id: string): string {
  const m = id.match(/(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : "";
}

export function normalizeDate(raw: unknown): string {
  if (!raw) return "";
  if (typeof raw === "string") return raw;
  if (raw instanceof Date) return raw.toISOString().slice(0, 10);
  return String(raw);
}

/** The title of a header as words: YAML reads `title: 2026` as a number and `title: 2026-12-01` as a day, `title: true` as a yes. A list or the like is none. */
export const titleOf = (raw: unknown): string =>
  typeof raw === "number" || typeof raw === "boolean" ? String(raw) : typeof raw === "string" || raw instanceof Date ? normalizeDate(raw) : "";

// Pull H1 + lead paragraph from a markdown body for card previews.
export function deriveCard(content: string): Card {
  // Split on CRLF too: with "\r" left on each line the H1 pattern never
  // matched a Windows-saved file, and the card fell back to the folder slug.
  const lines = content.split(/\r?\n/);
  let h1: string | null = null;
  let i = 0;
  while (i < lines.length && !h1) {
    const m = lines[i].match(/^#\s+(.+)$/);
    if (m) h1 = m[1].trim();
    i++;
  }
  while (i < lines.length && lines[i].trim() === "") i++;
  const chunk: string[] = [];
  while (i < lines.length && lines[i].trim() !== "" && !lines[i].startsWith("#") && !lines[i].startsWith("---")) {
    chunk.push(lines[i].replace(/^>\s?/, "").trim());
    i++;
  }
  const lead = chunk.length ? chunk.join(" ").replace(/\s+/g, " ").slice(0, 280) : null;
  return { h1, lead };
}

// OPS_RUNS_DIR-relative resolver for the ids of reports. Report ids are now
// "<job>/<YYYY-MM>/<file>.md" (content/ops-runs/<job>/...) — no "runs/" segment.
export function safeResolve(id: string): string | null {
  const filePath = path.resolve(OPS_RUNS_DIR, id);
  // The folder itself is an answer too: the routes then say that it is no report.
  if (filePath === OPS_RUNS_DIR) return OPS_RUNS_DIR;
  return filePath.startsWith(OPS_RUNS_DIR + path.sep) ? filePath : null;
}

// Logical-id resolver (universal item paths). Content-tier ids (missions/, vault/,
// inbox/, projects/) resolve under CONTENT_ROOT; others under ROOT.
// The id stays logical; only the physical base differs. The guard accepts either
// root, since DODD_HOME can put CONTENT_ROOT outside ROOT.
export function safeResolveItem(id: string): string | null {
  // A job prompt from a pack checked out outside the code root (lib/pack-roots.ts).
  const external = resolveExternalItem(id);
  if (external) return external;
  const base = itemRoot(id);
  const filePath = path.resolve(base, id);
  if (!isUnderAllowedRoot(filePath)) {
    return null;
  }
  return filePath;
}

/** True when `p` names a Markdown file by extension ("Mark as read" changes nothing else). */
export function isMarkdownPath(p: string): boolean {
  return path.extname(p).toLowerCase() === ".md";
}

/**
 * The last guard before a file is read or changed, run on a path that exists: its real location (symlinks and
 * junctions followed) must still be inside one of `roots`, so a link inside content/ cannot
 * lead to a file elsewhere. False when the real path cannot be resolved.
 */
export function realPathInside(p: string, roots: string[]): boolean {
  let real: string;
  try {
    real = fs.realpathSync(p);
  } catch {
    return false;
  }
  return roots.some((root) => {
    let r = root;
    try {
      r = fs.realpathSync(root);
    } catch {
      /* a root that does not exist matches nothing real */
    }
    return real === r || real.startsWith(r + path.sep);
  });
}

/** Roots an item id may really resolve into: the code root, the content root, and packs beside the core. */
export function itemRealRoots(): string[] {
  return [ROOT, CONTENT_ROOT, ...externalModuleRoots().map((r) => r.dir)];
}
