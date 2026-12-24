import { iconTree, type IconName } from '../icons/svg.ts';
import { el, toHtml, type El } from '../markup.ts';

/**
 * `inline` sits in a sentence, `external` leaves Dodd in a new tab, `page` opens the full page of what is shown,
 * `filter` is a ready-made filter with its count, `more` leads to the rest of a list.
 */
export const TEXT_LINK_KINDS = ['inline', 'external', 'page', 'filter', 'more'] as const;
export type TextLinkKind = (typeof TEXT_LINK_KINDS)[number];

export interface TextLinkOptions {
  /** The address, built by the host. */
  href: string;
  /** The words. A blank one gives way to the address, so a link always has a name. */
  label: string;
  kind?: TextLinkKind;
  /** The number beside a `filter` link. */
  count?: number;
  /** A `filter` link whose filter is set now. The host leads it to the list without that filter. */
  current?: boolean;
  className?: string;
}

const ICONS: Partial<Record<TextLinkKind, IconName>> = { external: 'external-link', page: 'arrows-maximize', more: 'chevron-right' };

/** False for an address that could run code (`javascript:`, `data:`): only relative, http(s) and mailto links are drawn as links. A blank one is no address: it would lead to the page itself. */
export function isSafeHref(href: unknown): href is string {
  if (typeof href !== 'string' || !href.trim()) return false;
  // Browsers skip control characters and spaces when they read the scheme, so they are dropped first.
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(href.replace(/[\u0000-\u0020\u007f-\u009f]/g, ''))?.[1];
  return scheme === undefined || /^(?:https?|mailto)$/i.test(scheme);
}

/** An unsafe address leaves an `<a>` without `href`: plain text that cannot be followed. Parts: label, count. */
export function textLinkTree({ href, label, kind = 'inline', count, current, className }: TextLinkOptions): El {
  if (!TEXT_LINK_KINDS.includes(kind)) throw new Error(`unknown text link kind: ${String(kind)}`);
  const safe = isSafeHref(href);
  const text = [label, href].find((t) => t?.trim()) ?? 'No address';
  const newTab = kind === 'external' && safe;
  const icon = kind === 'external' && !safe ? undefined : ICONS[kind];
  const counted = kind === 'filter' && count !== undefined;
  return el(
    'a',
    [
      ['class', className ? `dodd-link dodd-focus ${className}` : 'dodd-link dodd-focus'],
      ['data-kind', kind],
      ...(safe ? ([['href', href]] as const) : []),
      ...(kind === 'filter' && current ? ([['aria-current', 'true']] as const) : []),
      ...(newTab ? ([['target', '_blank'], ['rel', 'noopener noreferrer']] as const) : []),
    ],
    [
      el('span', [['data-part', 'label']], counted ? `${text} · ` : text),
      ...(counted ? [el('span', [['data-part', 'count']], String(count))] : []),
      ...(icon ? [iconTree(icon, newTab ? { label: ', opens in a new tab' } : {})] : []),
    ],
  );
}

/** The link as plain HTML for the View Kit; pair it with text-link.css. */
export function textLinkHtml(options: TextLinkOptions): string {
  return toHtml(textLinkTree(options));
}
