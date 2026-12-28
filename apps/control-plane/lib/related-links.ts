import "server-only";

// Links to a document that got another name or title: they are written anew, so that they still lead to it.

import fs from "node:fs";
import path from "node:path";
import { againWhenChanged, FileChangedError, replaceFile } from "@dodd/core-lib/fs-atomic";
import { readToWrite } from "@dodd/core-lib/read-to-write";
import { CONTENT_ROOT } from "@/lib/config";
import { safeResolveItem } from "@/lib/fs-utils";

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

  const relink = (id: string, seen: { text?: boolean }) => {
    if (id === move.oldId || id === move.newId) return;
    const file = safeResolveItem(id);
    if (!file || !path.resolve(file).startsWith(root) || !/\.md$/i.test(file) || !fs.existsSync(file)) return;
    const raw = fs.readFileSync(file, "utf8");
    if (seen.text && !raw) throw new FileChangedError(file); // an editor has emptied it and writes in a moment
    seen.text ||= !!raw;
    const dir = path.posix.dirname(id);
    let next = raw.replace(/\[\[([^\]|\n]+?)(\|[^\]\n]+)?\]\]/g, (whole, target: string, label?: string) => {
      const key = target.trim().toLowerCase();
      if (!names.has(key)) return whole;
      // Keep what the link showed: its label, or the name it was written with.
      const shown = label ?? (idForms.has(key) ? "" : `|${target.trim()}`);
      return `[[${newBase}${shown}]]`;
    });
    next = next.replace(/(\]\()([^)\s]+)(\s+"[^"]*")?\)/g, (whole, open: string, address: string, title = "") => {
      const norm = (p: string) => path.posix.normalize(p.replace(/^\.\//, ""));
      for (const link of [address, address.replace(/#[^#]*$/, "")]) { // as it is written (C#.md), then without its heading
        const abs = link.startsWith("/") ? norm(link.slice(1)) : norm(dir === "." ? link : `${dir}/${link}`);
        if (norm(link) !== move.oldId && abs !== move.oldId) continue;
        const rel = norm(link) === move.oldId ? move.newId : path.posix.relative(dir, move.newId);
        return `${open}${rel}${address.slice(link.length)}${title})`;
      }
      return whole;
    });
    if (next !== raw) {
      if (readToWrite(file) !== raw) throw new FileChangedError(file); // one that would lose letters stays, and is named
      replaceFile(file, raw, next);
      changed.push(id);
    }
  };
  for (const id of sourceIds) {
    try {
      const seen = {};
      againWhenChanged(() => relink(id, seen));
    } catch {
      failed.push(id);
    }
  }
  return { changed, failed };
}
