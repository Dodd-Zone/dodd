// Second line of defence for D48: whatever the host's cleaner left in, no picture of another website is asked for before a press.
// It works on text, because a browser asks for a picture while it reads the HTML, before any script runs.
import { outsideAddress } from './pictures.ts';

/** Attributes that make a browser fetch something. */
const FETCHES = new Set(['src', 'srcset', 'poster', 'background']);
/** The held address waits here, where no browser looks. */
export const HELD = 'data-held-';
export const heldNames = [...FETCHES].map((name) => HELD + name);

/** `srcset` holds several. */
export const addressesIn = (name: string, value: string): string[] => (name === 'srcset' ? value.split(/[\s,]+/) : [value]);

/** True unless the address is surely one of this workspace. In doubt it is held, and the browser, which knows its own host, puts it back. */
function mayAskOthers(name: string, raw: string): boolean {
  const value = raw.replace(/^["']|["']$/g, '').replace(/&amp;/gi, '&');
  return /&(?:#|\w+;)/.test(value) || addressesIn(name, value).some((address) => outsideAddress(address) !== null);
}

/**
 * Cleaned HTML, made ready for a page: addresses of other websites are renamed, and code and tables get what they need to scroll inside
 * themselves. Only constant text is added, and only around and inside real tags, so it can't open markup that the cleaner had closed.
 */
export function holdPictures(html: string): string {
  let out = '';
  let from = 0;
  let tables = 0;
  const add = (at: number, text: string, next = at) => { out += html.slice(from, at) + text; from = next; };
  const tag = /<(\/?)([a-z][^\s/>]*)/gi;
  for (let m = tag.exec(html); m; m = tag.exec(html)) {
    const [, end, name] = m;
    const kind = name.toLowerCase();
    if (kind === 'table' && !end) { tables += 1; add(m.index, '<div data-part="table" tabindex="0">'); }
    if (kind === 'pre' && !end) add(tag.lastIndex, ' tabindex="0"');
    // The attributes, as a browser reads them: a value may hold brackets, and text that looks like a tag.
    const attribute = /[\s/]*([^\s/>][^\s/>=]*)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s>]*))?/y;
    let last = tag.lastIndex;
    attribute.lastIndex = last;
    for (let a = attribute.exec(html); a; a = attribute.exec(html)) {
      last = attribute.lastIndex;
      const at = a.index + a[0].indexOf(a[1]);
      const what = a[1].toLowerCase();
      if (FETCHES.has(what) && mayAskOthers(what, a[2] ?? '')) add(at, HELD);
    }
    const close = html.indexOf('>', last);
    tag.lastIndex = close < 0 ? html.length : close + 1;
    if (kind === 'table' && end && tables > 0) { tables -= 1; add(tag.lastIndex, '</div>'); }
  }
  return out + html.slice(from);
}
