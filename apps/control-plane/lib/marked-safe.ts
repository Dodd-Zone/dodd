// Safety for the Library's markdown rendering (marked -> HTML -> innerHTML).
// Importing this module registers it with `marked` as a side effect; lib/links.ts
// imports it, so every render path that registers wiki-links gets it too.
//
// Raw HTML in a document is shown as text, except a short list of plain tags
// without attributes (details, summary, br, kbd, ...) and <a href> to a safe
// address. That also fixes placeholders like `<path>` or `<message>` written
// outside backticks, which the browser used to swallow as unknown elements.
// Link and image addresses keep http(s), mailto, anchors and relative paths;
// anything else (javascript:, data:text/html) becomes "#".

import { marked } from "marked";

const PLAIN_TAGS = new Set(["details", "summary", "br", "hr", "kbd", "sub", "sup", "mark", "s", "b", "i", "em", "strong", "u", "small", "code"]);
const SAFE_URL = /^(https?:|mailto:|#|\/(?!\/)|\.{1,2}\/|[^:/?#]+(?:[/?#]|$))/i;
const SAFE_IMG = /^(https?:|data:image\/(?:png|jpe?g|gif|webp);|\/(?!\/)|\.{1,2}\/|[^:/?#]+(?:[/?#]|$))/i;

const escapeTag = (s: string) => s.replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escapeAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;");

const escapeAmp = (s: string) => s.replace(/&/g, "&amp;");

// Named entities that can hide a scheme (or break it up) in an address. A browser
// decodes entities in an attribute value, so `javascript&colon;x` is a javascript:
// URL once it sits in an href. Numeric references are decoded for every code point;
// this table covers the named ones worth recognising.
const NAMED_ENTITIES: Record<string, string> = {
  colon: ":", tab: "\t", newline: "\n", lpar: "(", rpar: ")", sol: "/", bsol: "\\", period: ".", comma: ",",
  semi: ";", excl: "!", num: "#", quest: "?", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  equals: "=", plus: "+", percnt: "%", lsqb: "[", rsqb: "]", lbrack: "[", rbrack: "]", lcub: "{", rcub: "}",
  lbrace: "{", rbrace: "}", vert: "|", verbar: "|", lowbar: "_", hyphen: "-", dash: "-", commat: "@", dollar: "$",
};

function decodeEntitiesOnce(s: string): string {
  // The trailing semicolon is optional: a browser decodes `&#58` and `&colon` too.
  return s.replace(/&(?:#[xX]([0-9a-fA-F]+)|#([0-9]+)|([a-zA-Z][a-zA-Z0-9]*));?/g, (m, hex?: string, dec?: string, name?: string) => {
    if (name !== undefined) return NAMED_ENTITIES[name.toLowerCase()] ?? m;
    const n = hex !== undefined ? parseInt(hex, 16) : parseInt(dec as string, 10);
    return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
  });
}

/** What a browser would make of an address: entities decoded (repeatedly, in case they are nested), then
 *  the characters it ignores inside a scheme (whitespace, control and invisible characters) removed. */
function effectiveUrl(u: string): string {
  let s = u;
  for (let i = 0; i < 4; i++) {
    const next = decodeEntitiesOnce(s);
    if (next === s) break;
    s = next;
  }
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\u0000-\u0020\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180e\u200b-\u200f\u2028-\u202f\u205f-\u206f\u3000\u3164\ufe00-\ufe0f\ufeff\uffa0]/g, "");
}

/** The address to put in an href/src, or "#". The test runs on the decoded form; the original text is returned
 *  and the caller escapes `&` when it writes it into an attribute. */
export function safeUrl(url: string, image = false): string {
  const u = url.trim();
  return (image ? SAFE_IMG : SAFE_URL).test(effectiveUrl(u)) ? u : "#";
}

/** A raw HTML token, made safe: allowed tags kept, everything else as text. */
export function safeHtml(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(\/?)([a-zA-Z][\w-]*)([^<>]*)>|</g, (m: string, close: string, tag?: string, attrs = "") => {
      if (!tag) return "&lt;";
      const t = tag.toLowerCase();
      const bare = !attrs.replace(/\/\s*$/, "").trim();
      if (PLAIN_TAGS.has(t) && bare) return `<${close}${t}>`;
      if (t === "a") {
        if (close && bare) return "</a>";
        const href = /^\s+href\s*=\s*"([^"]*)"\s*$/i.exec(attrs)?.[1];
        if (!close && href !== undefined && safeUrl(href) !== "#") {
          return `<a href="${escapeAttr(href)}" target="_blank" rel="noopener noreferrer">`;
        }
      }
      return escapeTag(m);
    });
}

marked.use({
  walkTokens(token) {
    // `marked` writes the address into the attribute without escaping `&`, so escape it here:
    // the browser then sees literal text, never a decoded entity.
    if (token.type === "link") token.href = escapeAmp(safeUrl(token.href));
    if (token.type === "image") token.href = escapeAmp(safeUrl(token.href, true));
  },
  renderer: {
    html(token) {
      return safeHtml(token.text);
    },
  },
});
