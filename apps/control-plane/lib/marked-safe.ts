// Safety for the Library's markdown rendering (marked -> HTML -> innerHTML).
// Importing this module registers it with `marked` as a side effect; lib/links.ts
// imports it, so every render path that registers wiki-links gets it too.
//
// Raw HTML in a document is shown as text, except a short list of plain tags
// without attributes (details, summary, br, kbd, ...) and <a href> to a safe
// address. That also fixes placeholders like `<path>` or `<message>` written
// outside backticks, which the browser used to swallow as unknown elements.
// Link and image addresses keep http(s), mailto, anchors and relative paths;
// anything else (javascript:, data:text/html) becomes "#". A picture from another
// website becomes a placeholder that loads it after a click (lib/outside-pictures.ts).

import { marked, type Token, type Tokens } from "marked";
import { outsideAddress, placeholderHtml, type OutsidePicture } from "./outside-pictures";

const PLAIN_TAGS = new Set(["details", "summary", "br", "hr", "kbd", "sub", "sup", "mark", "s", "b", "i", "em", "strong", "u", "small", "code"]);
const SAFE_URL = /^(https?:|mailto:|#|\/(?!\/)|\.{1,2}\/|[^:/?#]+(?:[/?#]|$))/i;
// No http(s): a whole address on another host never reaches an <img>.
const SAFE_IMG = /^(data:image\/(?:png|jpe?g|gif|webp);|\/(?!\/)|\.{1,2}\/|[^:/?#]+(?:[/?#]|$))/i;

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

type PictureToken = OutsidePicture & { type: "outsidePicture"; raw: string };

/** The plain words of some tokens: a description, or what a link says. */
const words = (tokens: Token[]): string =>
  (tokens as Tokens.Generic[]).map((t) => (t.type === "wikilink" ? t.display : t.tokens ? words(t.tokens) : t.type === "br" ? " " : (t.text ?? ""))).join("");

/** Nothing else stands on the line of `tokens[i]`. */
function alone(tokens: Token[], i: number): boolean {
  const ends = (t: Token | undefined, newline: RegExp) => !t || t.type === "br" || (t.type === "text" && newline.test(t.text));
  return ends(tokens[i - 1], /\n[ \t]*$/) && ends(tokens[i + 1], /^[ \t]*\n/);
}

/** Swaps every picture from another website for its placeholder. A button must not be inside a link, so a
 *  link (`[..](..)`, or a raw <a> up to its </a>) keeps words and its placeholders follow it. */
function holdPictures(all: Token[]): Token[] {
  let held: PictureToken[] | null = null; // inside a link: its pictures so far
  let inMarkdownLink = false;
  const release = (tokens: Token[], at: number): number => {
    const pictures = held ?? [];
    held = null;
    tokens.splice(at, 0, ...pictures);
    return pictures.length;
  };
  const read = (tokens: Token[], hasLines = false): void => {
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i] as Tokens.Generic;
      if (t.type === "image") {
        const address = outsideAddress(t.href) ?? outsideAddress(effectiveUrl(t.href));
        if (address === null) continue;
        const description = words(t.tokens ?? []).replace(/\s+/g, " ").trim();
        const picture: PictureToken = { type: "outsidePicture", raw: t.raw, address, description, title: t.title, place: hasLines && !held && alone(tokens, i) ? "box" : "line" };
        if (held) {
          held.push(picture);
          picture.named = !inMarkdownLink;
          tokens[i] = { type: "text", raw: t.raw, text: inMarkdownLink ? "" : description || "Picture" };
        } else tokens[i] = picture;
      } else if (t.type === "link" && inMarkdownLink) {
        read(t.tokens ?? []); // `marked` accepts a link in a link; the outer one holds the pictures
      } else if (t.type === "link") {
        const first = (held ??= []).length;
        inMarkdownLink = true;
        read((t.tokens ??= []));
        inMarkdownLink = false;
        const own = held.slice(first);
        if (own.length && !words(t.tokens).trim()) {
          const text = own.map((p) => p.description).filter(Boolean).join(" ") || "Picture";
          t.tokens.push({ type: "text", raw: text, text });
          for (const p of own) p.named = true;
        }
        i += release(tokens, i + 1);
      } else if (t.type === "html") {
        if (inMarkdownLink) continue;
        for (const [, close] of safeHtml(t.text).matchAll(/<(\/?)a\b/g)) {
          if (close) i += release(tokens, i + 1);
          else held ??= [];
        }
      } else if (t.type === "table") {
        for (const cell of [t.header, ...t.rows].flat()) read(cell.tokens);
      } else if (t.type === "list") read(t.items);
      else if (t.tokens) read(t.tokens, t.type === "paragraph" || t.type === "text");
    }
  };
  read(all);
  release(all, all.length); // a raw link that was never closed
  return all;
}

marked.use({
  hooks: { processAllTokens: holdPictures },
  extensions: [{ name: "outsidePicture", renderer: (token) => placeholderHtml(token as unknown as PictureToken) }],
  walkTokens(token) {
    // `marked` writes the address into the attribute without escaping `&`, so escape it here:
    // the browser then sees literal text, never a decoded entity.
    if (token.type === "link") token.href = escapeAmp(safeUrl(token.href));
    if (token.type === "image") token.href = escapeAmp(safeUrl(token.href, true));
    // `marked` takes the text after a raw <code>, <kbd>, <pre> or <script> for finished HTML. Here it is text as anywhere else.
    if (token.type === "text") token.escaped = false;
  },
  renderer: {
    html(token) {
      return safeHtml(token.text);
    },
  },
});
