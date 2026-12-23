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

/** Markdown -> HTML that is safe to put in innerHTML. A [[wiki-link]] in it says what it leads to, for a page that opens it itself (the
 *  Library); `itemHref` makes it a link to that item's address instead. */
export function renderMarkdown(source: string, { itemHref }: { itemHref?: (id: string) => string } = {}): CleanHtml {
  const html = marked.parse(source, { async: false }) as string;
  const escaped = (href: string) => href.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  const plain = (id: string) => id.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
  return asCleanHtml(itemHref ? html.replace(/(<a class="wiki-link") data-target-id="([^"]*)"/g, (_, a: string, id: string) => `${a} href="${escaped(itemHref(plain(id)))}"`) : html);
}
