import type { ReactElement } from 'react';
import { toReact } from '../react.ts';
import { iconTree, type IconName, type IconOptions, type IconSize } from './svg.ts';

export interface IconProps extends IconOptions {
  name: IconName;
  size?: IconSize;
}

/** A Tabler outline icon at 16 or 20 px, `currentColor`, decorative unless `label` is set. */
export function Icon({ name, ...options }: IconProps): ReactElement {
  return toReact(iconTree(name, options));
}
