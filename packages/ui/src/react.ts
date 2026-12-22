import { createElement, type ReactElement } from 'react';
import type { El } from './markup.ts';

/** An attribute name as a React prop: `class` and the SVG presentation names change; aria-*, data-* stay. */
export function reactName(name: string): string {
  if (name === 'class') return 'className';
  if (name.startsWith('aria-') || name.startsWith('data-')) return name;
  return name.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
}

export function toReact(node: El, key?: number): ReactElement {
  const props: Record<string, string | number> = {};
  if (key !== undefined) props.key = key;
  for (const [k, v] of node.attrs) props[reactName(k)] = v;
  const kids = typeof node.children === 'string' ? node.children : node.children?.map((c, i) => toReact(c, i));
  return createElement(node.tag, props, kids);
}
