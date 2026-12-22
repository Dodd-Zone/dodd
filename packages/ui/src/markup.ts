// One small element tree, rendered two ways: to an HTML string (the View Kit,
// plain elements) and to React elements (the dashboard). A component describes
// its markup once, here, so both hosts share tags, attributes and data-part names.
// This file has no React import: the plain host bundles it alone.

export type Attrs = ReadonlyArray<readonly [name: string, value: string]>;
export interface El {
  readonly tag: string;
  readonly attrs: Attrs;
  /** Child elements, or one text string (escaped on output). */
  readonly children?: readonly El[] | string;
}

export function el(tag: string, attrs: Attrs, children?: readonly El[] | string): El {
  return { tag, attrs, children };
}

/** Escapes text and attribute values the way React does, so both outputs match byte for byte. */
export function escapeText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;');
}

export function toHtml(node: El): string {
  const attrs = node.attrs.map(([k, v]) => ` ${k}="${escapeText(v)}"`).join('');
  if (node.tag === 'input') return `<input${attrs}/>`; // it has no end tag
  const inner =
    node.children === undefined ? '' : typeof node.children === 'string' ? escapeText(node.children) : node.children.map(toHtml).join('');
  return `<${node.tag}${attrs}>${inner}</${node.tag}>`;
}
