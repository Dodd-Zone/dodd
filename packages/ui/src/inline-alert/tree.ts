import { disclosureTree } from '../disclosure/tree.ts';
import { iconTree } from '../icons/svg.ts';
import { el, toHtml, type El } from '../markup.ts';
import type { Plain } from '../row/tree.ts';
import { glyphTree } from '../status/glyphs.ts';
import { textOf, textOr } from '../text.ts';

export const ALERT_TONES = ['info', 'warning', 'error', 'partial'] as const;
export type AlertTone = (typeof ALERT_TONES)[number];

/** One thing that could not be read. */
export interface AlertSource {
  /** A file, a folder, a feed. */
  name: string | null | undefined;
  /** Why: "timed out after 10 s". */
  reason?: string | null;
}

/** `N` is what may stand at the end: any React node in React, `Plain` in the plain form. */
export interface InlineAlertOptions<N = Plain> {
  /** `partial`: some of it was read. The host keeps showing that part, under the alert. */
  tone: AlertTone;
  /** What is wrong and what to do about it, in one sentence. */
  text: string | null | undefined;
  /** What could not be read, in a fold. A partial read without it says that what is missing is not known. */
  sources?: readonly AlertSource[] | null;
  /** What the fold counts, one and several of them. `null` counts nothing. */
  sourceNoun?: readonly [one: string, many: string] | null;
  /** One way on, such as a link to the setting. */
  action?: N;
  className?: string;
}

const TONES: Record<AlertTone, { spoken: string; role?: string; blank: string }> = {
  info: { spoken: 'Note: ', blank: 'No details were given' },
  warning: { spoken: 'Warning: ', role: 'status', blank: 'Something needs attention' },
  error: { spoken: 'Error: ', role: 'alert', blank: 'Something went wrong' },
  partial: { spoken: 'Incomplete: ', role: 'status', blank: 'Only a part could be read' },
};

/** The fold with what could not be read, or nothing. */
export function sourcesFold(sources: InlineAlertOptions['sources'], noun: InlineAlertOptions['sourceNoun'] = ['source', 'sources']): { label: string; detail: string | undefined; list: El } | undefined {
  if (!sources?.length) return undefined;
  return {
    label: 'Details',
    detail: noun ? `${sources.length} ${noun[sources.length === 1 ? 0 : 1]}` : undefined,
    list: el('ul', [['data-part', 'sources'], ['role', 'list']], sources.map((source) => el('li', [], [
      el('span', [['data-part', 'name'], ['dir', 'auto']], textOr(source?.name, 'Unnamed source')),
      el('span', [['data-part', 'reason'], ['dir', 'auto']], textOr(source?.reason, 'could not be read')),
    ]))),
  };
}

export const alertWords = (tone: AlertTone, text: unknown): string => textOr(text, TONES[tone]?.blank ?? '');

/** Parts: band, main, glyph, text, spoken, unknown, action, sources, name, reason. `own` holds the places that React fills itself. */
export function inlineAlertTree({ tone, text, sources, sourceNoun, action, className }: InlineAlertOptions, own: { words?: El; fold?: El } = {}): El {
  if (!ALERT_TONES.includes(tone)) throw new Error(`unknown alert tone: ${String(tone)}`);
  const { spoken, role } = TONES[tone];
  const fold = sourcesFold(sources, sourceNoun);
  const end = typeof action === 'object' && action !== null ? [action] : textOf(action);
  return el('div', [['class', className ? `dodd-alert ${className}` : 'dodd-alert'], ['data-tone', tone]], [
    el('div', [['data-part', 'band']], [
      el('div', [['data-part', 'main']], [
        el('span', [['data-part', 'glyph'], ['aria-hidden', 'true']], [tone === 'info' ? glyphTree('running') : tone === 'error' ? glyphTree('failed') : iconTree('alert-triangle')]),
        // The words alone are announced, not the button and the fold beside them.
        el('div', [['data-part', 'text'], ...(role ? [['role', role] as const] : [])], [
          el('span', [['data-part', 'spoken']], spoken),
          own.words ?? el('span', [['dir', 'auto']], alertWords(tone, text)),
          ...(tone === 'partial' && !fold ? [el('span', [['data-part', 'unknown']], ' · what is missing is not known')] : []),
        ]),
      ]),
      ...(end.length ? [el('div', [['data-part', 'action']], end)] : []),
    ]),
    ...(fold ? [own.fold ?? disclosureTree({ label: fold.label, detail: fold.detail }, [fold.list], false)] : []),
  ]);
}

/** The alert as plain HTML for the View Kit; pair it with inline-alert.css, disclosure.css and focus.css. */
export function inlineAlertHtml(options: InlineAlertOptions): string {
  return toHtml(inlineAlertTree(options));
}
