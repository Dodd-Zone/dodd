import { el, toHtml, type El } from '../markup.ts';
import { layoutOf, rowListTree, type RowLayout, type RowPreset } from '../row/tree.ts';
import { textOr } from '../text.ts';

export interface SkeletonOptions {
  /** What is being read, for assistive technology: "Loading tasks". */
  label: string;
  /** How many rows: the number that is expected, at most 20. */
  rows?: number;
  /** The `layout` of the list that comes, so that nothing moves sideways when it does. */
  layout?: RowPreset | RowLayout;
  /** The rows that come have a line under their title. */
  note?: boolean;
  className?: string;
}

const PLAIN: RowLayout = { key: 64, cells: [56], status: 64 };
/**
 * What the metadata of a preset's card usually is: its width in px, and what gives the line its height. A tag is higher than text, a link is a
 * target on a phone, and `null` is an entry that most records don't have.
 */
type CardEntry = readonly [width: number, holds?: 'tag' | 'link'] | null;
const CARDS: Record<RowPreset, readonly CardEntry[]> = {
  task: [[64], [88], [24, 'tag']],
  agenda: [[56]],
  project: [[36, 'link'], [52, 'link'], [62, 'link'], [62, 'link'], [72]],
  mission: [null, [72], null],
  roadmap: [[60], null, [56]],
  step: [null, null, null],
};
const bar = el('span', [['data-part', 'bar']]);
const part = (name: string, on: unknown, children: readonly El[] = [bar]): El[] => (on === undefined || on === false ? [] : [el('span', [['data-part', name]], children)]);

/** Rows without content, in the columns of a Row list. Parts: bar, name. */
export function skeletonTree({ label, rows = 4, layout = PLAIN, note = false, className }: SkeletonOptions): El {
  const { lead, key, progress, progressUnder, cells, status } = layoutOf(layout);
  const card = typeof layout === 'string' ? CARDS[layout] : [];
  const cell = (_: unknown, i: number): El => {
    const usual = card[i];
    const holds = usual === null ? 'nothing' : usual?.[1];
    return el('span', [['data-part', 'cell'], ...(holds ? ([['data-holds', holds]] as const) : []), ...(usual ? ([['style', `--_width:${usual[0]}px`]] as const) : [])], [bar]);
  };
  const row = el('li', [['class', 'dodd-row']], [
    ...part('lead', lead), ...part('key', key, [el('span', [['class', 'dodd-key']], [bar])]),
    ...part('main', true, [bar, ...part('note', note)]),
    ...part('progress', progress ?? progressUnder), ...part('meta', cells?.length ? true : undefined, (cells ?? []).map(cell)), ...part('status', status),
  ]);
  const name = textOr(label, 'Loading');
  const many = Number.isSafeInteger(rows) ? Math.min(Math.max(rows, 1), 20) : 4;
  return el('div', [['class', className ? `dodd-skeleton ${className}` : 'dodd-skeleton'], ['role', 'status']], [
    el('span', [['data-part', 'name']], name),
    el('div', [['aria-hidden', 'true']], [rowListTree({ label: name, layout }, Array.from({ length: many }, () => row))]),
  ]);
}

/** A loading skeleton as plain HTML for the View Kit; pair it with skeleton.css, row.css and key.css. */
export const skeletonHtml = (options: SkeletonOptions): string => toHtml(skeletonTree(options));
