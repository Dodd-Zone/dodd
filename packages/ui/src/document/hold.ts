// Second line of defence for D48: whatever the host's cleaner left in, no picture of another website is asked for before a press.
// It works on text, because a browser asks for a picture while it reads the HTML, before any script runs.
import { outsideAddress, PICTURE_STATES, pictureHtml } from './pictures.ts';

/** Attributes that make a browser fetch something. */
const FETCHES = new Set(['src', 'srcset', 'poster', 'background']);
/** The held address waits here, where no browser looks. */
export const HELD = 'data-held-';
export const heldNames = [...FETCHES].map((name) => HELD + name);

/** The space of HTML. `\s` holds more, such as the no-break space, which is part of a name or a value there. */
const WS = '\\t\\n\\f\\r ';

/** The addresses an attribute asks for. `srcset` holds several, read as a browser reads them: an address ends at a space, so it may hold a comma. */
export function addressesIn(name: string, value: string): string[] {
  if (name !== 'srcset') return [value];
  const found: string[] = [];
  const address = new RegExp(`[${WS},]*([^${WS}]+)`, 'y');
  for (let m = address.exec(value); m; m = address.exec(value)) {
    found.push(m[1].replace(/(?<!,),+$/, ''));
    if (m[1].endsWith(',')) continue;
    // What describes it goes on to the next comma that is not in brackets.
    let at = address.lastIndex;
    while (at < value.length && value[at] !== ',') at = value[at] === '(' ? value.indexOf(')', at) + 1 || value.length : at + 1;
    address.lastIndex = at;
  }
  return found;
}

/** Whether a page could ask another host for it. One that can't be read here counts too, because the browser may read it. */
const mayBeOutside = (address: string) => outsideAddress(address) !== null || !['https', 'http'].every((scheme) => URL.canParse(address, `${scheme}://here.invalid/`));
/** True unless the address is surely one of this workspace. In doubt it is held, and the browser, which knows its own host, puts it back. */
function mayAskOthers(name: string, raw: string): boolean {
  const value = raw.replace(/^["']|["']$/g, '').replace(/&amp;/gi, '&');
  return /&(?:#|\w+;)/.test(value) || addressesIn(name, value).some(mayBeOutside);
}

/** A comment, in the four ways to end one, or what a browser takes for one; or the start of a tag. */
const MARKUP = new RegExp(`<!--(?:-?>|[^]*?(?:--!?>|$))|<(?:[!?]|/(?![a-z]))[^>]*>?|<(/?)([a-z][^${WS}/>]*)`, 'gi');
/** One attribute. A value may hold brackets, and text that looks like a tag. */
const ATTRIBUTE = new RegExp(`[${WS}/]*([^${WS}/>][^${WS}/>=]*)(?:[${WS}]*=[${WS}]*("[^"]*"|'[^']*'|[^${WS}>]*))?`, 'y');

/**
 * What stands in these is text in one place and markup in another (SVG, a list of options, a page without a script), and cleaned HTML has
 * none of them. From the first one on nobody can say for sure where a tag begins, so nothing is added any more, and every attribute that
 * fetches is held by its name alone, wherever it stands. The browser puts back what belongs to its own host.
 * A name without `=` after it fetches nothing, so it stays the word it is.
 */
const UNSURE = new Set(['svg', 'math', 'select', 'textarea', 'title', 'style', 'script', 'xmp', 'iframe', 'noembed', 'noframes', 'noscript', 'plaintext']);
const BY_NAME = new RegExp(`(?<=[${WS}/"'])(?=(?:${[...FETCHES].join('|')})[${WS}]*=)`, 'gi');

/** The drawings in the placeholders of this package, to the letter. They are constant and closed, so a reader can step over a whole one. */
const OWN_DRAWINGS = [...new Set(PICTURE_STATES.flatMap((state) => pictureHtml({ address: 'https://a.invalid/', place: 'box', state }).match(/<svg[^]*?<\/svg>/g) ?? []))];

/**
 * Cleaned HTML, made ready for a page: addresses of other websites are renamed, code and tables get what they need to scroll inside
 * themselves, lists take the direction of their text, and headings count from `headingLevel`: the highest one in the text stands there, whatever its number. It reads tags and comments the way a browser does. Only constant text without a quote is added, so it can't end a value.
 */
export function holdPictures(html: string, headingLevel = 1): string {
  // A text may begin with "##": counted from its own highest heading, so that no level is left out under the one above it.
  let top = 6;
  if (headingLevel > 1) {
    for (const [, end, name] of html.matchAll(MARKUP)) if (!end && name && /^h[1-6]$/i.test(name)) top = Math.min(top, Number(name[1]));
  }
  let out = '';
  let from = 0;
  let tables = 0;
  const add = (at: number, text: string) => { out += html.slice(from, at) + text; from = at; };
  MARKUP.lastIndex = 0;
  for (let m = MARKUP.exec(html); m; m = MARKUP.exec(html)) {
    const [, end, name] = m;
    if (!name) continue; // a comment
    const kind = name.toLowerCase();
    const drawing = kind === 'svg' && !end && OWN_DRAWINGS.find((svg) => html.startsWith(svg, m.index));
    if (drawing) { MARKUP.lastIndex = m.index + drawing.length; continue; }
    if (!end && UNSURE.has(kind)) return out + html.slice(from, m.index) + html.slice(m.index).replace(BY_NAME, HELD);
    if (kind === 'table' && !end) { tables += 1; add(m.index, '<div data-part=table role=group aria-label=Table tabindex=0>'); }
    // With a space after it, or an unquoted value would go on into what follows.
    if (kind === 'pre' && !end) add(MARKUP.lastIndex, ' role=group aria-label=Code tabindex=0 ');
    // They keep their look: only what a screen reader is told changes.
    if (headingLevel > 1 && !end && /^h[1-6]$/.test(kind)) add(MARKUP.lastIndex, ` aria-level=${Math.min(6, headingLevel + Number(kind[1]) - top)} `);
    let last = ATTRIBUTE.lastIndex = MARKUP.lastIndex;
    for (let a = ATTRIBUTE.exec(html); a; a = ATTRIBUTE.exec(html)) {
      last = ATTRIBUTE.lastIndex;
      const what = a[1].toLowerCase();
      if (FETCHES.has(what) && mayAskOthers(what, a[2] ?? '')) add(a.index + a[0].indexOf(a[1]), HELD);
    }
    // Behind the others, because a browser takes the first of two: a renderer that gives a direction itself is right.
    if ((kind === 'ul' || kind === 'ol') && !end) add(last, ' dir=auto');
    const close = html.indexOf('>', last);
    MARKUP.lastIndex = close < 0 ? html.length : close + 1;
    if (kind === 'table' && end && tables > 0) { tables -= 1; add(MARKUP.lastIndex, '</div>'); }
  }
  return out + html.slice(from);
}
