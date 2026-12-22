// Pictures from other websites load only after a press (D48): asking for one tells its website that the document was opened, when, and
// from where. Taken over from the dashboard's lib/outside-pictures.ts (Dodd-Zone/dodd#184), with the states of the approved sheet.
import { buttonTree } from '../button/tree.ts';
import { iconTree } from '../icons/svg.ts';
import { el, toHtml, type Attrs, type El } from '../markup.ts';
import { glyphTree } from '../status/glyphs.ts';
import { textOf } from '../text.ts';

export const PICTURE_STATES = ['idle', 'loading', 'failed'] as const;
export type PictureState = (typeof PICTURE_STATES)[number];

export interface OutsidePictureOptions {
  /** The whole address, as `outsideAddress` gives it. */
  address: string;
  /** Plain text. Without it the picture is called "Picture". */
  description?: string | null;
  title?: string | null;
  /** `box`: it stands alone on its line. `line`: in a line of text, or beside its link. */
  place?: 'box' | 'line';
  /** The link beside it says the description already, so the button does not. */
  named?: boolean;
  state?: PictureState;
}

const HERE = 'here.invalid';
/** The whole address when a browser would ask another host for it, else null. The browser's own parser decides, for a page on https and one on http, so `//host`, `\\host` and `https:host` count too. */
export function outsideAddress(address: string): string | null {
  for (const scheme of ['https', 'http']) {
    try {
      const url = new URL(address, `${scheme}://${HERE}/`);
      if (/^https?:$/.test(url.protocol) && url.host !== HERE) return url.href;
    } catch {
      /* not an address: nothing would be asked */
    }
  }
  return null;
}

/** Spans and a button, so it is valid inside a paragraph. Parts: glyph, about, name, site, state. */
export function pictureTree({ address, description, title, place = 'line', named = false, state = 'idle' }: OutsidePictureOptions): El {
  if (!PICTURE_STATES.includes(state)) throw new Error(`unknown picture state: ${String(state)}`);
  const whole = outsideAddress(address);
  if (!whole) throw new Error('not the address of a picture from another website');
  const { host } = new URL(whole);
  const words = textOf(description);
  const failed = state === 'failed';
  const about = `${named || !words ? (failed ? ': picture' : '') : `: ${words}`} from ${host}`;
  const name = `${failed ? 'Try again' : 'Load picture'}${about}`;
  const box = place === 'box';
  const said = el('span', [['data-part', 'state'], ['role', 'status']], state === 'loading' ? 'Loading picture…' : failed ? [glyphTree('failed'), el('span', [], "Couldn't load the picture")] : '');
  const data: Attrs = [
    ['data-place', box ? 'box' : 'line'], ['data-state', state], ['data-address', whole], ['data-description', words],
    ...(textOf(title) ? [['data-title', textOf(title)] as const] : []), ...(named ? [['data-named', ''] as const] : []),
  ];
  return el('span', [['class', 'dodd-picture'], ...data], [
    ...(box ? [
      el('span', [['data-part', 'glyph'], ['aria-hidden', 'true']], [iconTree('photo-off')]),
      el('span', [['data-part', 'about']], [
        el('span', [['data-part', 'name'], ['dir', 'auto']], words || 'Picture'),
        el('span', [['data-part', 'site']], `From ${host}`),
        said,
      ]),
    ] : []),
    // In a line the button says everything; in a box its name does.
    buttonTree(box ? (failed ? 'Try again' : 'Load picture') : name, { busy: state === 'loading', busyLabel: 'Loading picture…', name }),
    ...(box ? [] : [said]),
  ]);
}

/** What stands in for a picture of another website, for a renderer that writes HTML; pair it with document.css, button.css and focus.css. `Document` and `watchDocument` make it work. */
export function pictureHtml(options: OutsidePictureOptions): string {
  return toHtml(pictureTree(options));
}
