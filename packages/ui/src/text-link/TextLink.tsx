import type { ComponentPropsWithRef, ElementType, ReactElement } from 'react';
import { toReact } from '../react.ts';
import { isSafeHref, textLinkTree, type TextLinkOptions } from './tree.ts';

export interface TextLinkProps extends TextLinkOptions, Omit<ComponentPropsWithRef<'a'>, keyof TextLinkOptions | 'children' | 'target' | 'rel'> {
  /** The host's router link, so a page change stays in the app. An external link is always a plain `<a>`. */
  as?: ElementType;
}

/** Text link: inline, external, "Open full page", a ready-made filter, or "more". Style it with `text-link.css`. */
export function TextLink({ href, label, kind, count, current, className, as, ...rest }: TextLinkProps): ReactElement {
  const inApp = kind !== 'external' && isSafeHref(href);
  return toReact(textLinkTree({ href, label, kind, count, current, className }), { parts: { root: rest }, as: inApp ? as : undefined });
}
