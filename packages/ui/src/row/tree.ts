import { keyTree } from '../key/tree.ts';
import { el, toHtml, type Attrs, type El } from '../markup.ts';
import { progressTree, type ProgressOptions } from '../progress/tree.ts';
import { statusTree, type StatusName } from '../status/glyphs.ts';
import { statusOf } from '../status/label.ts';
import { textOf, textOr } from '../text.ts';
import { isSafeHref } from '../text-link/tree.ts';

/** What the plain form puts in a slot: a text, or an element of this package. */
export type Plain = El | string | number | null | undefined;

/** A row with more cells than this is a table: use the Data table. */
export const MOST_CELLS = 8;

/** The slots of a row. `N` is what a slot may hold: any React node in React, `Plain` in the plain form. */
export interface RowOptions<N = Plain> {
  /** What the record is called. A blank one is "Untitled". */
  title: string | null | undefined;
  /** The record's page or panel, built by the host. Without one the row is no link, such as a step that has no task yet. */
  href?: string | null;
  /** The record's key. Leave it out where records have none; `null` is a key that is missing: "–". */
  recordKey?: string | number | null;
  /** Before the key: a date, a time, a checkbox. */
  lead?: N;
  /** Beside the title: what names the record elsewhere, such as its key after it, or the pull request of a step. A link in it is a target of its own. */
  tags?: N;
  /** One line under the title. */
  note?: N;
  progress?: Omit<ProgressOptions, 'className'> | null;
  /** The metadata, one entry a column. Keep an empty entry (`null`) where a record has no value, so that the columns stay in place. */
  meta?: readonly N[];
  /** A word from data, or a kind with its label. `null` is a status that is missing: "Unknown". */
  status?: string | { kind: StatusName; label?: string } | null;
  /** Controls at the end. Each is a target of its own, beside the link and not in it. Everything here but a plain text keeps its presses from the row. */
  actions?: N;
  /** The panel of this record is open. */
  selected?: boolean;
  /** The record can be read but not changed here. */
  readOnly?: boolean;
  /** Why the record can't be shown: "File can't be read". It takes the place of progress, metadata and status. */
  fault?: string | null;
  className?: string;
}

/** The least width of a column in px. `end` lines its content up on the right, as for numbers. */
export type RowColumn = number | { width: number; end: true };

/** Widths that several lists share, so that their columns line up. Inside one list they line up by themselves. */
export interface RowLayout {
  lead?: number;
  key?: number;
  progress?: number;
  /** The width of the figure beside the bar, so that the bars are equally long: "120 of 120" needs more than "5/8". */
  figure?: number;
  cells?: readonly RowColumn[];
  status?: number;
  /** In a narrow place the status stands beside the key, not under the title: for rows with a long line of metadata. */
  statusFirst?: boolean;
  /** Too much for one line in a list narrower than 960px: the metadata stands under the title there. */
  wide?: boolean;
  /** The progress stands under the title, with its number below the bar, and may be as long as the title's column. */
  progressUnder?: boolean;
}

/** The layouts of the presets. */
export const ROW_LAYOUTS = {
  task: { key: 96, cells: [72, 112, 40], status: 96 },
  agenda: { lead: 96, key: 96, cells: [72], status: 96 },
  project: { key: 64, cells: [{ width: 64, end: true }, { width: 72, end: true }, { width: 80, end: true }, { width: 80, end: true }, { width: 88, end: true }], status: 120, statusFirst: true, wide: true },
  mission: { key: 64, progress: 168, figure: 68, cells: [128, { width: 88, end: true }, { width: 64, end: true }], status: 80, wide: true },
  roadmap: { key: 88, figure: 64, cells: [80, 176, { width: 88, end: true }], status: 104, statusFirst: true, wide: true, progressUnder: true },
} as const satisfies Record<string, RowLayout>;
export type RowPreset = keyof typeof ROW_LAYOUTS;

export interface RowListOptions {
  /** Names the list, for assistive technology: "Tasks of ATLAS". */
  label: string;
  /** A preset's name, or widths of its own. */
  layout?: RowPreset | RowLayout;
  className?: string;
}

const inside = (content: Plain): readonly El[] | string => (typeof content === 'object' && content !== null ? [content] : textOf(content));
const flag = (name: string, on: unknown): Attrs => (on ? [[name, '']] : []);

/** One record. Parts: lead, key, main, title, name, tags, read-only, note, progress, meta, cell, status, fault, actions. `barTip` is what React puts after the bar. */
export function rowTree({ title, href, recordKey, lead, tags, note, progress, meta, status, actions, selected = false, readOnly = false, fault, className }: RowOptions, barTip?: El): El {
  if (meta && meta.length > MOST_CELLS) throw new Error(`a row has at most ${MOST_CELLS} metadata entries, not ${meta.length}`);
  const link = isSafeHref(href) && href !== '';
  const broken = textOf(fault);
  const part = (name: string, content: Plain, ...more: Attrs): El => el('span', [['data-part', name], ...more], inside(content));
  const state = status === undefined ? undefined : typeof status === 'object' && status !== null ? status : statusOf(status);
  const name = el('span', [['data-part', 'name'], ['dir', 'auto']], textOr(title, 'Untitled'));
  return el(
    'li',
    [
      ['class', className ? `dodd-row ${className}` : 'dodd-row'],
      ...flag('data-link', link), ...flag('data-selected', selected), ...flag('data-read-only', readOnly), ...flag('data-fault', broken),
    ],
    [
      ...(inside(lead).length ? [part('lead', lead)] : []),
      ...(recordKey === undefined ? [] : [part('key', keyTree({ value: recordKey }))]),
      el('span', [['data-part', 'main']], [
        el(link ? 'a' : 'span', [
          ['data-part', 'title'],
          ...(link ? ([['class', 'dodd-focus'], ['href', href]] as const) : []),
          ...(selected ? ([['aria-current', 'true']] as const) : []),
        ], [name]),
        ...(inside(tags).length ? [part('tags', tags)] : []),
        ...(readOnly ? [el('span', [['data-part', 'read-only']], 'read-only')] : []),
        ...(inside(note).length ? [part('note', note)] : []),
      ]),
      ...(broken
        ? [part('fault', statusTree('failed', { label: broken }))]
        : [
            ...(progress ? [el('span', [['data-part', 'progress']], [progressTree(progress), ...(barTip ? [barTip] : [])])] : []),
            ...(meta?.length ? [el('span', [['data-part', 'meta']], meta.map((cell) => part('cell', cell)))] : []),
            ...(state ? [part('status', statusTree(state.kind, { label: state.label }))] : []),
          ]),
      ...(inside(actions).length ? [part('actions', actions, ...flag('data-own', typeof actions === 'object'))] : []),
    ],
  );
}

/** A layout by the name of its preset, or as it is given. */
export function layoutOf(layout: RowPreset | RowLayout): RowLayout {
  const given = typeof layout === 'string' ? (Object.hasOwn(ROW_LAYOUTS, layout) ? ROW_LAYOUTS[layout] : undefined) : layout;
  if (!given) throw new Error(`unknown row layout: ${String(layout)}`);
  return given;
}

/** The list around the rows; it holds the columns they share. */
export function rowListTree({ label, layout = {}, className }: RowListOptions, rows: readonly El[]): El {
  const { lead, key, progress, figure, cells = [], status, statusFirst, wide, progressUnder } = layoutOf(layout);
  const columns = cells.map((column) => (typeof column === 'number' ? { width: column, end: false } : column));
  const widths: [string, number | undefined][] = [['--key-width', key], ['--_lead', lead], ['--_progress', progress], ['--progress-figure-width', figure], ['--_status', status], ...columns.map((c, i): [string, number] => [`--_c${i + 1}`, c.width])];
  const style = widths.flatMap(([name, width]) => {
    if (width === undefined) return [];
    if (!Number.isFinite(width) || width < 0) throw new Error(`a row column needs a width in px, not ${String(width)}`);
    return [`${name}:${width}px`];
  });
  columns.forEach((c, i) => { if (c.end) style.push(`--_j${i + 1}:end`); });
  return el('ul', [
    ['class', className ? `dodd-rows ${className}` : 'dodd-rows'], ['role', 'list'], ['aria-label', textOr(label, 'Records')],
    ...flag('data-status-first', statusFirst), ...flag('data-wide', wide), ...flag('data-progress-under', progressUnder), ...(style.length ? [['style', style.join(';')] as const] : []),
  ], rows);
}

/** A list of rows as plain HTML for the View Kit; pair it with row.css, key.css, status.css, progress.css and focus.css. */
export function rowListHtml({ rows, ...list }: RowListOptions & { rows: readonly RowOptions[] }): string {
  return toHtml(rowListTree(list, rows.map((row) => rowTree(row))));
}
