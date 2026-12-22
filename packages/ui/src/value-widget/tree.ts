import { spinnerTree } from '../button/spinner.ts';
import { el, toHtml, type El } from '../markup.ts';
import { NO_TEXT, textOf } from '../text.ts';
import { timeWords, type TimeInput } from '../time/words.ts';

export const VALUE_STATES = ['ok', 'loading', 'invalid', 'revoked'] as const;
export type ValueState = (typeof VALUE_STATES)[number];

export interface ValueWidgetOptions {
  label: string;
  /** The fact. It is drawn in the `ok` state only, so a revoked one leaves the page at once. Empty or not a number: invalid. */
  value?: number | string | null;
  unit?: string | null;
  /** When the value was read: "as of 06:00". Given but unreadable, or ahead of now: "as of an unknown time". */
  asOf?: TimeInput | null;
  state?: ValueState;
  className?: string;
}

/** "06:00" today, else the day with it. The clock time is in the text, so nothing has to be pressed to see it. */
function asOfTree(input: TimeInput): El {
  const words = timeWords({ ...input, format: 'ago' }) && timeWords({ ...input, format: 'clock' });
  if (!words) return el('span', [['data-part', 'as-of']], '· as of an unknown time');
  const text = words.text.startsWith('in ') ? words.exact : words.text.replace(/^today (?=\d)/, '');
  return el('span', [['data-part', 'as-of']], [el('span', [], '· as of '), el('time', [['dateTime', words.dateTime]], text)]);
}

/** Parts: label, value, as-of, state. */
export function valueWidgetTree({ label, value, unit, asOf, state = 'ok', className }: ValueWidgetOptions): El {
  if (!VALUE_STATES.includes(state)) throw new Error(`unknown value state: ${String(state)}`);
  const known = typeof value === 'number' ? Number.isFinite(value) : typeof value === 'string' && value.trim() !== '';
  const now = state === 'ok' && !known ? 'invalid' : state;
  const words = { ok: '', loading: 'Loading…', invalid: 'Value unavailable', revoked: 'Removed by the project' }[now];
  return el('span', [['class', className ? `dodd-value-widget ${className}` : 'dodd-value-widget'], ['data-state', now]], [
    el('span', [['data-part', 'label']], textOf(label) || NO_TEXT),
    now === 'ok'
      ? el('span', [['data-part', 'value']], [el('span', [], [String(value), textOf(unit)].filter(Boolean).join(' ')), ...(asOf ? [asOfTree(asOf)] : [])])
      : el('span', [['data-part', 'state']], [...(now === 'loading' ? [spinnerTree] : []), el('span', [], words)]),
  ]);
}

/** The widget as plain HTML for the View Kit; pair it with value-widget.css, and button.css for its spinner. */
export function valueWidgetHtml(options: ValueWidgetOptions): string {
  return toHtml(valueWidgetTree(options));
}
