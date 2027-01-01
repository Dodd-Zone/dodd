// The document beside a question of a round, by its place under content/. Only that folder counts: the Library also looks into Dodd's own code
// for what isn't on one of its shelves, and an agent names this path. Pinned by scripts/round-routes.selftest.ts.

import fs from "node:fs";
import path from "node:path";
import { documentId } from "@dodd/tasks/round-model";
import type { CleanHtml } from "@dodd/ui/document/html";
import { WORKSPACE_CONTENT_DIRS } from "@dodd/core-lib/content-model-defaults";
import { CONTENT_ROOT } from "@/lib/config";
import { readDoc } from "@/lib/data/doc-cache";
import { why } from "@/lib/data/read-error";
import { displayTitle } from "@/lib/format/display";
import { realPathInside } from "@/lib/fs-utils";
import { renderMarkdown } from "@/lib/markdown";
import { near, withoutTitle } from "./document";
import { itemHref } from "./library-fields";
import { recordLoader } from "./record-view";

export interface RoundDocument { html: CleanHtml; /** The Library has a page for it. Under modules/ and packs/ it reads Dodd's own code, not the workspace. */ inLibrary: boolean }

export const loadRoundDocument = recordLoader<RoundDocument>("This document", async (id) => {
  if (documentId(`content/${id}`) !== id) return null;
  const file = path.join(CONTENT_ROOT, id), name = `content/${id}`;
  let doc: ReturnType<typeof readDoc>, inside = false;
  try {
    if (!fs.statSync(file).isFile()) return null;
    // By its real path: a link under content/ must not lead out of it, not even into Dodd's own code.
    inside = realPathInside(file, [CONTENT_ROOT]);
    doc = inside ? readDoc(file) : null;
    if (inside && !doc) fs.readFileSync(file); // says why
  } catch (err) {
    if (["ENOENT", "ENOTDIR"].includes((err as NodeJS.ErrnoException).code ?? "")) return null;
    throw new Error(`${name} can't be opened: ${why(err)}.`);
  }
  if (!inside) throw new Error(`${name} can't be opened: it leads out of the folder content/.`);
  if (!doc) return null;
  const title = typeof doc.data.title === "string" ? doc.data.title : doc.card.h1;
  return { html: renderMarkdown(withoutTitle(doc.content, displayTitle({ title: title ?? "", id })), { itemHref, near: near(id) }), inLibrary: WORKSPACE_CONTENT_DIRS.includes(id.split("/")[0]!) };
});
