// The one way the dashboard turns markdown into HTML for innerHTML (the Library
// reader, reports). Importing lib/links here registers both
// marked extensions before the first parse: lib/marked-safe (raw HTML as text
// except a few plain tags, safe link and image addresses) and the [[wiki-link]]
// renderer. A route that imported `marked` itself got them only if another
// module had loaded lib/links first; scripts/render-safety.selftest.ts fails
// when anything but this file, lib/links and lib/marked-safe imports `marked`.

import { asCleanHtml, type CleanHtml } from "@dodd/ui/document/html";
import { marked } from "marked";
import "./links"; // side effect: marked-safe and the wiki-link extension

/** Markdown -> HTML that is safe to put in innerHTML. */
export function renderMarkdown(source: string): CleanHtml {
  return asCleanHtml(marked.parse(source, { async: false }) as string);
}
