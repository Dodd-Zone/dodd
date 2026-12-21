import type { ReactElement } from 'react';
import { toReact } from '../react.ts';
import { statusTree, type StatusKind, type StatusOptions } from './glyphs.ts';

export interface StatusProps extends StatusOptions {
  kind: StatusKind;
}

/** Status: glyph plus word in its colour, no fill (D33). Style it with `status.css`. */
export function Status({ kind, ...options }: StatusProps): ReactElement {
  return toReact(statusTree(kind, options));
}
