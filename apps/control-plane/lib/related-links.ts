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
 *  ids of the documents that were rewritten. */
export function relinkDocuments(
  sourceIds: string[],
  move: { oldId: string; newId: string; oldTitle?: string; newTitle?: string },
): string[] {
  const oldBase = move.oldId.replace(/\.md$/i, "");
  const newBase = move.newId.replace(/\.md$/i, "");
  const idForms = new Set([move.oldId, oldBase].map((s) => s.toLowerCase()));
  // Only a new title: just the links written with the old title need changing.
  const moved = move.oldId !== move.newId;
  const names = new Set(moved ? [...idForms, path.posix.basename(oldBase).toLowerCase()] : []);
  if (move.oldTitle && move.oldTitle !== move.newTitle) names.add(move.oldTitle.toLowerCase().trim());
  if (!names.size) return [];
  const root = path.resolve(CONTENT_ROOT) + path.sep;
  const changed: string[] = [];

  for (const id of sourceIds) {
    if (id === move.oldId || id === move.newId) continue;
    const file = safeResolveItem(id);
    if (!file || !path.resolve(file).startsWith(root) || !/\.md$/i.test(file) || !fs.existsSync(file)) continue;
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
  }
  return changed;
}

/** Point every [[target]] / [[target|label]] in one document at an existing
 *  item (Content health's "Repair"). The label, or the old name when there was
 *  none, stays what the link shows. Returns how many links changed. */
export function repairLink(sourceId: string, target: string, toId: string): number {
  const idx = getLinkIndex();
  if (!idx.itemsById.has(toId)) throw new RelatedLinkError(`no item ${toId}`, 404);
  const file = safeResolveItem(sourceId);
  const root = path.resolve(CONTENT_ROOT) + path.sep;
  if (!file || !path.resolve(file).startsWith(root) || !/\.md$/i.test(file) || !fs.existsSync(file)) {
    throw new RelatedLinkError("links can only be repaired in markdown files under content/", 403);
  }
  const key = target.trim().toLowerCase();
  if (!key) throw new RelatedLinkError("no link target given", 400);
  const newBase = toId.replace(/\.md$/i, "");
  let count = 0;
  const raw = fs.readFileSync(file, "utf8");
  const next = raw.replace(/\[\[([^\]|\n]+?)(\|[^\]\n]+)?\]\]/g, (whole, t: string, label?: string) => {
    if (t.trim().toLowerCase() !== key) return whole;
    count++;
    return `[[${newBase}${label ?? `|${t.trim()}`}]]`;
  });
  if (count) writeFileAtomic(file, next);
  return count;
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

  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  const text = raw.replace(/\s+$/, "");
  // An existing "## Related" section that is the last one: add to its list.
  const lines = text.split(/\r?\n/);
  let heading = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (/^##\s+Related\s*$/i.test(lines[i])) {
      heading = i;
      break;
    }
    if (/^#{1,2}\s/.test(lines[i])) break;
  }
  const out = heading >= 0 ? `${text}${eol}${line}${eol}` : `${text}${eol}${eol}## Related${eol}${eol}${line}${eol}`;
  writeFileAtomic(file, out);
  return { added: true, line };
}
