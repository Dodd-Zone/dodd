'use client';
import { createContext, useContext, useId, useState, type KeyboardEvent, type MouseEvent, type ReactElement, type ReactNode } from 'react';
import { slot, toReact } from '../react.ts';
import { shownTab, tabListTree, tabPanelTree, type LocalTab, type TabListOptions, type TabSet } from './tree.ts';

const Tabs = createContext<(TabSet & { select: (tab: string) => void }) | null>(null);

function useTabs(name: string) {
  const set = useContext(Tabs);
  if (!set) throw new Error(`${name} needs LocalTabs around it`);
  return set;
}

export interface LocalTabsProps {
  tabs: readonly LocalTab[];
  /** Controlled: the host decides, for example from the address. */
  value?: string | null;
  /** Uncontrolled: the tab at first. */
  defaultValue?: string;
  onValueChange?: (tab: string) => void;
  /** The start of the ids of the tabs and their panels. */
  id?: string;
  /** One `TabList`, and a `TabPanel` for each tab. They may stand far apart: the list in a record's header, the panels in its body. */
  children: ReactNode;
}

/** Local tabs: views of one record. They are not pages; for those the host has links. It draws nothing itself. */
export function LocalTabs({ tabs, value, defaultValue, onValueChange, id, children }: LocalTabsProps): ReactElement {
  const own = useId();
  const [chosen, setChosen] = useState(defaultValue);
  const shown = shownTab({ tabs, value: value === undefined ? chosen : value });
  const select = (tab: string) => {
    if (tab === shown) return;
    if (value === undefined) setChosen(tab);
    onValueChange?.(tab);
  };
  return <Tabs value={{ id: id ?? own, tabs, value: shown, select }}>{children}</Tabs>;
}

/** The tabs themselves. The arrow keys, Home and End show another one. Style it with `local-tabs.css` and `focus.css`. */
export function TabList(options: TabListOptions): ReactElement {
  const set = useTabs('TabList');
  const at = (target: EventTarget) => Array.from((target as Element).closest('[role=tablist]')?.children ?? []).indexOf((target as Element).closest('[role=tab]')!);
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const [from, count] = [at(e.target), set.tabs.length];
    // Where people read from right to left, the next tab stands at the left.
    const on = getComputedStyle(e.currentTarget).direction === 'rtl' ? -1 : 1;
    const to = { ArrowRight: from + on + count, ArrowLeft: from - on + count, Home: 0, End: count - 1 }[e.key];
    if (to === undefined || from < 0 || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    set.select(set.tabs[to % count].id);
    (e.currentTarget.children[to % count] as HTMLElement).focus();
  };
  const onClick = (e: MouseEvent) => {
    const tab = set.tabs[at(e.target)];
    if (tab) set.select(tab.id);
  };
  return toReact(tabListTree(options, set), { parts: { root: { onKeyDown, onClick } } });
}

export interface TabPanelProps {
  /** The id of its tab. */
  tab: string;
  /** Stays in the page while another tab shows, so nothing typed in it is lost. */
  children?: ReactNode;
  className?: string;
}

/** What one tab shows. */
export function TabPanel({ tab, children, className }: TabPanelProps): ReactElement {
  const set = useTabs('TabPanel');
  // React takes an empty text for false.
  return toReact(tabPanelTree(set, tab, [slot('content')], className), { slots: { content: children }, parts: { root: { hidden: tab !== set.value } } });
}
