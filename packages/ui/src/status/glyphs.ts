import { iconTree } from '../icons/svg.ts';
import { el, toHtml, type El } from '../markup.ts';
import { textOf } from '../text.ts';

/** The eight statuses (D33): one glyph per status, the same on every page. */
export const STATUS_KINDS = ['todo', 'running', 'waiting', 'late', 'done', 'failed', 'blocked', 'skipped'] as const;
export type StatusKind = (typeof STATUS_KINDS)[number];

export const STATUS_LABEL: Record<StatusKind, string> = {
  todo: 'To do',
  running: 'Running',
  waiting: 'Waiting',
  late: 'Late',
  done: 'Done',
  failed: 'Failed',
  blocked: 'Blocked',
  skipped: 'Skipped',
};

/** States that say what they mean in another status's glyph and colour (D33); a lock and a drawn question mark stand for the two that have none. */
export const STATUS_TONES = ['healthy', 'active', 'attention', 'off', 'protected', 'unknown'] as const;
export type StatusTone = (typeof STATUS_TONES)[number];
export type StatusName = StatusKind | StatusTone;

export const TONE_LABEL: Record<StatusTone, string> = {
  healthy: 'Healthy',
  active: 'Active',
  attention: 'Needs attention',
  off: 'Off',
  protected: 'Protected',
  unknown: 'Unknown',
};
const TONE_GLYPH: Partial<Record<StatusTone, StatusKind>> = { healthy: 'done', active: 'running', attention: 'late', off: 'skipped' };

/** Dodd's own drawings on a 16 grid (not pack icons), stroked 1.5 px, round caps, `currentColor`. */
type Shape = readonly [tag: string, attrs: ReadonlyArray<readonly [string, string]>];
const RING: Shape = ['circle', [['cx', '8'], ['cy', '8'], ['r', '5.25']]];
const SHAPES: Record<StatusKind, readonly Shape[]> = {
  // hollow circle
  todo: [RING],
  // small filled dot
  running: [['circle', [['cx', '8'], ['cy', '8'], ['r', '3'], ['fill', 'currentColor'], ['stroke', 'none']]]],
  // clock: ring and two hands
  waiting: [RING, ['path', [['d', 'M8 5.25V8l1.75 1.25']]]],
  // exclamation in a circle: a stroke and a separate dot, so it differs from the clock
  late: [
    RING,
    ['path', [['d', 'M8 4.75V8.5']]],
    ['circle', [['cx', '8'], ['cy', '11'], ['r', '0.75'], ['fill', 'currentColor'], ['stroke', 'none']]],
  ],
  // check
  done: [['path', [['d', 'M4.5 8.5l2.5 2.5 4.5-5.5']]]],
  // cross
  failed: [['path', [['d', 'M5 5l6 6M11 5l-6 6']]]],
  // slashed circle
  blocked: [RING, ['path', [['d', 'M4.3 11.7l7.4-7.4']]]],
  // six separated arcs: 6 x (3 + 2.5) = the ring's circumference
  skipped: [['circle', [['cx', '8'], ['cy', '8'], ['r', '5.25'], ['stroke-dasharray', '3 2.5'], ['stroke-linecap', 'butt']]]],
};

export function isStatusKind(kind: unknown): kind is StatusKind {
  return (STATUS_KINDS as readonly unknown[]).includes(kind);
}

export function isStatusName(name: unknown): name is StatusName {
  return isStatusKind(name) || (STATUS_TONES as readonly unknown[]).includes(name);
}

/** A question mark in the ring: "Unknown" is a tone, not one of the eight, and has its own drawing. */
const QUESTION: readonly Shape[] = [
  RING,
  ['path', [['d', 'M6.4 6.4a1.6 1.6 0 1 1 2.3 1.45c-.45.22-.7.5-.7.95v.2']]],
  ['circle', [['cx', '8'], ['cy', '11'], ['r', '0.75'], ['fill', 'currentColor'], ['stroke', 'none']]],
];

/** The drawing alone, for a component that shows its own word beside it. */
export function glyphTree(kind: StatusKind): El {
  return drawn(SHAPES[kind]);
}

function drawn(shapes: readonly Shape[]): El {
  return el(
    'svg',
    [
      ['width', '16'], ['height', '16'], ['viewBox', '0 0 16 16'], ['fill', 'none'], ['stroke', 'currentColor'],
      ['stroke-width', '1.5'], ['stroke-linecap', 'round'], ['stroke-linejoin', 'round'], ['focusable', 'false'],
    ],
    shapes.map(([tag, attrs]) => el(tag, attrs)),
  );
}

export interface StatusOptions {
  /** Replaces the default word, e.g. a project's own label for the kind. Empty or blank text keeps the default word: a status never has an empty name. */
  label?: string;
  className?: string;
}

/**
 * Glyph and word, coloured text, no fill. The glyph is hidden from assistive
 * technology: the visible word is the accessible name. Parts: glyph, label.
 */
export function statusTree(kind: StatusName, { label, className }: StatusOptions = {}): El {
  if (!isStatusName(kind)) throw new Error(`unknown status: ${String(kind)}`);
  const own = isStatusKind(kind) ? kind : TONE_GLYPH[kind];
  const word = textOf(label) || (isStatusKind(kind) ? STATUS_LABEL[kind] : TONE_LABEL[kind]);
  return el('span', [['class', className ? `dodd-status ${className}` : 'dodd-status'], ['data-kind', kind]], [
    el('span', [['data-part', 'glyph'], ['aria-hidden', 'true']], [own ? glyphTree(own) : kind === 'protected' ? iconTree('lock') : drawn(QUESTION)]),
    el('span', [['data-part', 'label']], word),
  ]);
}

/** The status as plain HTML for the View Kit; pair it with status.css. */
export function statusHtml(kind: StatusName, options?: StatusOptions): string {
  return toHtml(statusTree(kind, options));
}
