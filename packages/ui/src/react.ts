import { createElement, type ElementType, type ReactElement } from 'react';
import type { El } from './markup.ts';

/** An attribute name as a React prop: `class`, `tabindex` and the SVG presentation names change; aria-*, data-* stay. */
export function reactName(name: string): string {
  if (name === 'class') return 'className';
  if (name === 'tabindex') return 'tabIndex';
  if (name.startsWith('aria-') || name.startsWith('data-')) return name;
  return name.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
}

/** `flex-grow:2;top:0` as the object React wants. */
const styleProp = (css: string) => Object.fromEntries(css.split(';').map((d) => [reactName(d.slice(0, d.indexOf(':'))), d.slice(d.indexOf(':') + 1)]));

export interface ReactOptions {
  /** Props React adds and the plain form has no use for (handlers, refs), by `data-part`; `root` is the outer element. */
  parts?: Readonly<Record<string, object>>;
  /** Renders the outer element with this component instead of its tag, e.g. a router's link. */
  as?: ElementType;
  /** Renders every link inside the outer element with this component. */
  link?: ElementType;
}

export function toReact(node: El, options: ReactOptions = {}, key?: number): ReactElement {
  const props: Record<string, unknown> = {};
  if (key !== undefined) props.key = key;
  for (const [k, v] of node.attrs) props[reactName(k)] = k === 'style' ? styleProp(v) : v;
  const { parts, link } = options;
  const part = key === undefined ? 'root' : props['data-part'];
  if (parts && typeof part === 'string' && Object.hasOwn(parts, part)) Object.assign(props, parts[part]);
  const kids = typeof node.children === 'string' ? node.children : node.children?.map((c, i) => toReact(c, { parts, link }, i));
  return createElement(options.as ?? (key !== undefined && node.tag === 'a' && link ? link : node.tag), props, kids);
}
