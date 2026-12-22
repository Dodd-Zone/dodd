import { el, toHtml, type El } from '../markup.ts';
import { NO_TEXT, textOf, textOr } from '../text.ts';

export interface LocalTab {
  id: string;
  /** "Compare files". A blank one gives way to the id. */
  label: string;
  /** How many are in it. `null` is a count that could not be read: "–", never 0. */
  count?: number | null;
}

export interface TabListOptions {
  /** Names the tabs, for assistive technology: "Views of this update". */
  label: string;
  className?: string;
}

/** What the list and its panels share: one id for all of them, and the tab that shows. */
export interface TabSet {
  id: string;
  tabs: readonly LocalTab[];
  /** The tab that shows. One that is not there, as from an old address, gives way to the first. */
  value?: string | null;
}

export function shownTab({ tabs, value }: Omit<TabSet, 'id'>): string | undefined {
  if (new Set(tabs.map((t) => t.id)).size !== tabs.length) throw new Error('two local tabs have the same id');
  return (tabs.find((t) => t.id === value) ?? tabs[0])?.id;
}

/** An id with spaces would be two. */
const idOf = (set: TabSet, kind: 'tab' | 'panel', tab: string) => `${set.id}-${kind}-${set.tabs.findIndex((t) => t.id === tab)}`;

/** Parts: tab, label, count. */
export function tabListTree({ label, className }: TabListOptions, set: TabSet): El {
  const shown = shownTab(set);
  return el('div', [['class', className ? `dodd-tab-list ${className}` : 'dodd-tab-list'], ['role', 'tablist'], ['aria-label', textOr(label, 'Views')]], set.tabs.map((tab) => el('button', [
    ['type', 'button'], ['class', 'dodd-focus'], ['data-part', 'tab'], ['role', 'tab'], ['id', idOf(set, 'tab', tab.id)],
    ['aria-selected', String(tab.id === shown)], ['aria-controls', idOf(set, 'panel', tab.id)], ['tabindex', tab.id === shown ? '0' : '-1'],
  ], [
    el('span', [['data-part', 'label'], ['dir', 'auto']], textOr(tab.label, tab.id)),
    ...(tab.count === undefined ? [] : [el('span', [['data-part', 'count']], textOf(tab.count) || NO_TEXT)]),
  ])));
}

export function tabPanelTree(set: TabSet, tab: string, content: readonly El[], className?: string): El {
  if (!set.tabs.some((t) => t.id === tab)) throw new Error(`no local tab has the id ${tab}`);
  return el('div', [
    ['class', className ? `dodd-tab-panel dodd-focus ${className}` : 'dodd-tab-panel dodd-focus'], ['role', 'tabpanel'], ['id', idOf(set, 'panel', tab)],
    ['aria-labelledby', idOf(set, 'tab', tab)], ['tabindex', '0'], ...(tab === shownTab(set) ? [] : [['hidden', ''] as const]),
  ], content);
}

export interface LocalTabsHtmlOptions extends TabListOptions, Omit<TabSet, 'tabs'> {
  /** `content` is HTML the host has escaped. */
  tabs: readonly (LocalTab & { content: string })[];
}

/**
 * Local tabs as plain HTML for the View Kit: the list, then its panels. The host's own script moves `aria-selected`, `tabindex` and `hidden`.
 * Pair it with local-tabs.css and focus.css.
 */
export function localTabsHtml({ label, className, ...set }: LocalTabsHtmlOptions): string {
  const END = '</div>';
  return toHtml(tabListTree({ label, className }, set)) + set.tabs.map((tab) => `${toHtml(tabPanelTree(set, tab.id, [])).slice(0, -END.length)}${tab.content}${END}`).join('');
}
