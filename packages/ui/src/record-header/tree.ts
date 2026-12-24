import { keyTree } from '../key/tree.ts';
import { el, toHtml, type Attrs, type El } from '../markup.ts';
import type { Plain } from '../row/tree.ts';
import { headingTag, type HeadingLevel } from '../section-header/tree.ts';
import { statusTree, type StatusName } from '../status/glyphs.ts';
import { statusOf } from '../status/label.ts';
import { textOf, textOr } from '../text.ts';

/** A word from data, or a kind with its label. */
type StatusWord = string | { kind: StatusName; label?: string };

/** `N` is what a place may hold: any React node in React, `Plain` in the plain form. */
export interface RecordHeaderOptions<N = Plain> {
  /** What the record is called. A blank one is "Untitled". It is never cut. */
  title: string | null | undefined;
  /** The app's top bar shows this title already: the header draws the rest without it. */
  hideTitle?: boolean;
  /** The level of the title as a heading: 1 where it names the page. */
  level?: HeadingLevel;
  /** The record's key. Leave it out where records have none; `null` is a key that is missing: "–". */
  recordKey?: string | number | null;
  /** A word from data, or a kind with its label. `null` is a status that is missing: "Unknown". Or a control of the host, such as a button that changes it. */
  status?: StatusWord | N;
  /** A few words each, or a component: "Started 2 Dec", a Tag, "waited 5h". An empty one is left out. */
  facts?: readonly N[];
  /** At the end of a wide header: the repositories of a project, the one action of a document. Under the title in a narrow one. */
  aside?: N;
  /** Under the title: the properties, a progress bar. */
  details?: N;
  /** Metrics side by side, as many as fit. */
  metrics?: readonly N[];
  /** At the lower edge: a TabList, or the host's links to the pages of the record. */
  tabs?: N;
  className?: string;
}

/** What only the package adds: the panel's buttons, its names for the parts, and the field of a title that is edited. */
export interface HeaderExtras {
  /** What a blank title is called. */
  blank?: string;
  tools?: El;
  title?: El;
  error?: El;
  titleAttrs?: Attrs;
  /** The id of the line with the key, the status and the facts. The title is described by it, where there is one. */
  lineId?: string;
}

const inside = (content: Plain): readonly El[] | string => (typeof content === 'object' && content !== null ? [content] : textOf(content));

/** Parts: frame, head, line, key, status, facts, fact, tools, title, name, aside, details, metrics, tabs. */
export function recordHeaderTree(options: RecordHeaderOptions, extras: HeaderExtras = {}): El {
  const { title, hideTitle = false, level = 2, recordKey, status, facts, aside, details, metrics, tabs, className } = options;
  const heading = headingTag(level);
  const part = (name: string, content: Plain, tag = 'div'): El[] => (inside(content).length ? [el(tag, [['data-part', name]], inside(content))] : []);
  const mark = ({ kind, label }: { kind: StatusName; label?: string }) => statusTree(kind, { label });
  const state = status === undefined ? undefined : typeof status !== 'object' || status === null ? mark(statusOf(status as string | null)) : 'tag' in status ? status : mark(status);
  const known = (facts ?? []).flatMap((fact) => part('fact', fact, 'span'));
  // On its own page a record says what it is before the facts about it, to the eye, the keyboard and a screen reader. A panel has them on the line above its title.
  const said = known.length ? [el(level === 1 ? 'div' : 'span', [['data-part', 'facts']], known)] : [];
  const line = [
    ...(recordKey === undefined ? [] : [el('span', [['data-part', 'key']], [keyTree({ value: recordKey })])]),
    ...(state ? [el('span', [['data-part', 'status']], [state])] : []),
    ...(level === 1 ? [] : said),
  ];
  const figures = (metrics ?? []).flatMap((metric) => (typeof metric === 'object' && metric !== null ? [metric] : textOf(metric) ? [el('span', [], textOf(metric))] : []));
  const id = line.length ? extras.lineId : undefined;
  const head = [
    ...(line.length ? [el('div', [['data-part', 'line'], ...(id ? [['id', id] as const] : [])], line)] : []),
    ...(extras.tools ? [el('div', [['data-part', 'tools']], [extras.tools])] : []),
    ...(hideTitle ? [] : [el(heading, [['data-part', 'title'], ...(extras.titleAttrs ?? []), ...(id ? [['aria-describedby', id] as const] : [])], [extras.title ?? el('span', [['data-part', 'name'], ['dir', 'auto']], textOr(title, extras.blank ?? 'Untitled'))])]),
    ...(extras.error && !hideTitle ? [extras.error] : []),
    ...(level === 1 ? said : []),
    ...part('aside', aside),
  ];
  return el('div', [['class', className ? `dodd-record-header ${className}` : 'dodd-record-header']], [
    el('div', [['data-part', 'frame']], [
      ...(head.length ? [el('div', [['data-part', 'head']], head)] : []),
      ...part('details', details),
      ...(figures.length ? [el('div', [['data-part', 'metrics']], figures)] : []),
      ...part('tabs', tabs),
    ]),
  ]);
}

/** A record header as plain HTML for the View Kit; pair it with record-header.css, key.css, status.css, focus.css and the CSS of what stands in it. */
export const recordHeaderHtml = (options: RecordHeaderOptions): string => toHtml(recordHeaderTree(options));
