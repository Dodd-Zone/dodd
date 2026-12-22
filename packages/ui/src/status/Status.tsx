import type { ReactElement } from 'react';
import { toReact } from '../react.ts';
import { statusTree, type StatusName, type StatusOptions } from './glyphs.ts';

export interface StatusProps extends StatusOptions {
  /** One of the eight statuses, or a tone that borrows a glyph. A label from data goes through `statusOf` first. */
  kind: StatusName;
}

/** Status: glyph plus word in its colour, no fill (D33). Style it with `status.css`. */
export function Status({ kind, ...options }: StatusProps): ReactElement {
  return toReact(statusTree(kind, options));
}
