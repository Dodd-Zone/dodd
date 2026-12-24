// The one way the dashboard turns markdown into HTML for innerHTML (the Library's
// documents, tasks, reports). Importing lib/links here registers both
// marked extensions before the first parse: lib/marked-safe (raw HTML as text
// except a few plain tags, safe link and image addresses) and the [[wiki-link]]
// renderer. A route that imported `marked` itself got them only if another
// module had loaded lib/links first; scripts/render-safety.selftest.ts fails
// when anything but this file, lib/links and lib/marked-safe imports `marked`.

import { asCleanHtml, type CleanHtml } from "@dodd/ui/document/html";
import { marked } from "marked";
import "./links"; // side effect: marked-safe and the wiki-link extension

/** Where the addresses lead that are written from the document's own place ("../b/README.md", "shot.png"). null: nowhere in the dashboard. */
export interface Nearby {
  link: (address: string) => string | null;
  picture: (address: string) => string | null;
}

const escaped = (href: string) => href.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
const plain = (value: string) => value.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
/** No scheme, no address of the dashboard, no place in the same text. */
const isNear = (address: string) => !/^(?:[a-z][a-z0-9+.-]*:|[/#])/i.test(address);

// What the renderer wrote. The quotes of an author are escaped everywhere, so nothing in a document can look like one of these.
const FOUND = /(<a class="wiki-link") data-target-id="([^"]*)"/g;
const NOT_FOUND = /<a class="wiki-link broken" data-broken-name="[^"]*" title="[^"]*">([^<]*)<\/a>/g;
const LINK = /<a href="([^"]*)"([^>]*)>((?:(?!<\/?a\b)[^])*)<\/a>/g;
const NEW_TAB = ' target="_blank" rel="noopener noreferrer"';
const PICTURE = /<img src="([^"]*)" alt="([^"]*)"([^>]*)>/g;

/**
 * Markdown -> HTML that is safe to put in innerHTML. A [[wiki-link]] in it says what it leads to, for a page that opens it itself;
 * `itemHref` makes it a link to that item's address instead, and one that leads nowhere is no link and says so. `near` does the same with
 * the addresses that count from the document's own folder.
 */
export function renderMarkdown(source: string, { itemHref, near }: { itemHref?: (id: string) => string; near?: Nearby } = {}): CleanHtml {
  let html = marked.parse(source, { async: false }) as string;
  if (near) {
    html = html
      .replace(PICTURE, (all, src: string, alt: string, rest: string) => {
        const address = plain(src);
        if (!isNear(address)) return all;
        const to = near.picture(address);
        return to === null ? `${alt || "A picture"} (this picture is not there, or can't be shown)` : `<img src="${escaped(to)}" alt="${alt}"${rest}>`;
      })
      .replace(LINK, (all, href: string, rest: string, words: string) => {
        const address = plain(href);
        if (!address || !isNear(address)) return all;
        const to = near.link(address);
        return to === null ? `${words} (not in the Library)` : `<a href="${escaped(to)}"${rest.replace(NEW_TAB, "")}>${words}</a>`;
      });
  }
  if (itemHref) {
    html = html
      .replace(FOUND, (_, a: string, id: string) => `${a} href="${escaped(itemHref(plain(id)))}"`)
      .replace(NOT_FOUND, (_, words: string) => `${words} (no document has this name)`);
  }
  return asCleanHtml(html);
}
