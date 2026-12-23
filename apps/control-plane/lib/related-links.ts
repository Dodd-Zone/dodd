import "server-only";

// Adding a link from one document to another without opening an editor on the
// first: a "- [[<id>|<title>]]" line under "## Related" at the end of its body.
// Linking by id (the link index also keys every item by its id) never picks
// the wrong document the way a bare name like [[README]] or [[summary]] can.

import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "@dodd/core-lib";
import { CONTENT_ROOT } from "@/lib/config";
import { safeResolveItem } from "@/lib/fs-utils";
import { getLinkIndex } from "@/lib/links";
import { withRelatedLine } from "@/lib/related-text";

export class RelatedLinkError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
    this.name = "RelatedLinkError";
  }
}

/** The wiki-link that points at an item by id, with its title as the label. */
export function wikiLinkTo(id: string, title?: string): string {
  const target = id.replace(/\.md$/i, "");
  const label = (title || "").replace(/[\]|\n]/g, " ").trim();
  return label ? `[[${target}|${label}]]` : `[[${target}]]`;
}

/** After an item moved from oldId to newId (a rename), point every link to it
 *  in `sourceIds` (the documents that linked to it, read from the link index
 *  before the move) at the new id: [[old-name]], [[inbox/old]], [[inbox/old.md]],
 *  [[Old title]] when the title changed too, and markdown links to the old
 *  path. A link that had no label keeps showing what it showed. Returns the
 *  ids of the documents that were rewritten, and of those that could not be:
 *  the move has happened by now, so one of them doesn't stop the others. */
export function relinkDocuments(
  sourceIds: string[],
  move: { oldId: string; newId: string; oldTitle?: string; newTitle?: string },
): { changed: string[]; failed: string[] } {
  const oldBase = move.oldId.replace(/\.md$/i, "");
  const newBase = move.newId.replace(/\.md$/i, "");
  const idForms = new Set([move.oldId, oldBase].map((s) => s.toLowerCase()));
  // Only a new title: just the links written with the old title need changing.
  const moved = move.oldId !== move.newId;
  const names = new Set(moved ? [...idForms, path.posix.basename(oldBase).toLowerCase()] : []);
  if (move.oldTitle && move.oldTitle !== move.newTitle) names.add(move.oldTitle.toLowerCase().trim());
  if (!names.size) return { changed: [], failed: [] };
  const root = path.resolve(CONTENT_ROOT) + path.sep;
  const changed: string[] = [];
  const failed: string[] = [];

  const relink = (id: string) => {
    if (id === move.oldId || id === move.newId) return;
    const file = safeResolveItem(id);
    if (!file || !path.resolve(file).startsWith(root) || !/\.md$/i.test(file) || !fs.existsSync(file)) return;
    const raw = fs.readFileSync(file, "utf8");
    const dir = path.posix.dirname(id);
    let next = raw.replace(/\[\[([^\]|\n]+?)(\|[^\]\n]+)?\]\]/g, (whole, target: string, label?: string) => {
      const key = target.trim().toLowerCase();
      if (!names.has(key)) return whole;
      // Keep what the link showed: its label, or the name it was written with.
      const shown = label ?? (idForms.has(key) ? "" : `|${target.trim()}`);
      return `[[${newBase}${shown}]]`;
    });
    next = next.replace(/(\]\()([^)\s]+)(\s+"[^"]*")?\)/g, (whole, open: string, link: string, title = "") => {
      const norm = (p: string) => path.posix.normalize(p.replace(/^\.\//, ""));
      const abs = link.startsWith("/") ? norm(link.slice(1)) : norm(dir === "." ? link : `${dir}/${link}`);
      if (norm(link) !== move.oldId && abs !== move.oldId) return whole;
      const rel = norm(link) === move.oldId ? move.newId : path.posix.relative(dir, move.newId);
      return `${open}${rel}${title})`;
    });
    if (next !== raw) {
      writeFileAtomic(file, next);
      changed.push(id);
    }
  };
  for (const id of sourceIds) {
    try {
      relink(id);
    } catch {
      failed.push(id);
    }
  }
  return { changed, failed };
}

export function addRelatedLink(fromId: string, toId: string): { added: boolean; line: string } {
  if (fromId === toId) throw new RelatedLinkError("a document cannot link to itself", 400);
  const idx = getLinkIndex();
  const to = idx.itemsById.get(toId);
  if (!to) throw new RelatedLinkError(`no item ${toId}`, 404);
  if (!idx.itemsById.has(fromId)) throw new RelatedLinkError(`no item ${fromId}`, 404);
  const file = safeResolveItem(fromId);
  const root = path.resolve(CONTENT_ROOT) + path.sep;
  if (!file || !path.resolve(file).startsWith(root) || !/\.md$/i.test(file)) {
    throw new RelatedLinkError("links can only be added to markdown files under content/", 403);
  }
  if (!fs.existsSync(file)) throw new RelatedLinkError(`no file for ${fromId}`, 404);

  const raw = fs.readFileSync(file, "utf8");
  const line = `- ${wikiLinkTo(toId, String(to.title || ""))}`;
  const target = toId.replace(/\.md$/i, "").toLowerCase();
  if (raw.toLowerCase().includes(`[[${target}|`) || raw.toLowerCase().includes(`[[${target}]]`)) return { added: false, line };

  writeFileAtomic(file, withRelatedLine(raw, line));
  return { added: true, line };
}
