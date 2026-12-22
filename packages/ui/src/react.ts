import { createElement, Fragment, type ElementType, type ReactElement, type ReactNode } from 'react';
import { el, type El } from './markup.ts';
import type { Plain } from './row/tree.ts';

/** An attribute name as a React prop: `class`, `tabindex` and the SVG presentation names change; aria-*, data-* stay. */
export function reactName(name: string): string {
  if (name === 'class') return 'className';
  if (name === 'tabindex') return 'tabIndex';
  if (name.startsWith('--')) return name;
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
  /** What the host put in each `slot`. */
  slots?: Readonly<Record<string, ReactNode>>;
}

const SLOT = '#slot';
/** A place in a tree for a React node of the host. Only React has it: the plain form puts elements there. */
export const slot = (name: string): El => el(SLOT, [['name', name]]);
/** What a tree takes for a node of the host: a text as it is, nothing for nothing, else its `slot`. */
export const hold = (name: string, node: ReactNode): Plain =>
  typeof node === 'string' || typeof node === 'number' || node === undefined ? node : node === null || typeof node === 'boolean' ? null : slot(name);

/** A key per child that holds when a part before it comes or goes: its part or tag, and the how manieth of them it is. */
function keysOf(children: readonly El[]): string[] {
  const seen = new Map<string, number>();
  return children.map(({ tag, attrs }) => {
    const name = attrs.find(([k]) => k === 'data-part')?.[1] ?? `<${tag}>`;
    const nth = (seen.get(name) ?? 0) + 1;
    seen.set(name, nth);
    return `${name} ${nth}`;
  });
}

export function toReact(node: El, options: ReactOptions = {}, key?: string): ReactElement {
  if (node.tag === SLOT) return createElement(Fragment, { key }, options.slots?.[node.attrs[0][1]]);
  const props: Record<string, unknown> = {};
  if (key !== undefined) props.key = key;
  for (const [k, v] of node.attrs) props[reactName(k)] = k === 'style' ? styleProp(v) : v;
  const { parts, link, slots } = options;
  const part = key === undefined ? 'root' : props['data-part'];
  if (parts && typeof part === 'string' && Object.hasOwn(parts, part)) Object.assign(props, parts[part]);
  const keys = typeof node.children === 'object' ? keysOf(node.children) : [];
  const kids = typeof node.children === 'string' ? node.children : node.children?.map((c, i) => toReact(c, { parts, link, slots }, keys[i]));
  return createElement(options.as ?? (key !== undefined && node.tag === 'a' && link ? link : node.tag), props, kids);
}
