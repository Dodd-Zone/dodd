import type { ComponentPropsWithRef, ElementType, ReactElement } from 'react';
import { toReact } from '../react.ts';
import { isSafeHref } from '../text-link/tree.ts';
import { linkButtonTree, type LinkButtonOptions } from './tree.ts';

export interface LinkButtonProps extends LinkButtonOptions, Omit<ComponentPropsWithRef<'a'>, keyof LinkButtonOptions | 'children' | 'target' | 'rel' | 'aria-label'> {
  /** The host's router link, so a page change stays in the app. An external link is always a plain `<a>`. */
  as?: ElementType;
}

/**
 * Goes somewhere and looks like `Button`. Style it with `button.css`. `className` lands on the wrapper, every other
 * prop on the `<a>`. There is no busy or disabled state: a link that can't be used isn't drawn.
 */
export function LinkButton({ href, label, variant, size, icon, external, name, className, as, ...rest }: LinkButtonProps): ReactElement {
  const inApp = !external && isSafeHref(href);
  return toReact(linkButtonTree({ href, label, variant, size, icon, external, name, className }), { parts: { control: rest }, link: inApp ? as : undefined });
}
