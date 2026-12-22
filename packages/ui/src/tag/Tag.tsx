import type { ReactElement } from 'react';
import { toReact } from '../react.ts';
import { tagTree, type TagOptions } from './tree.ts';

/** Tag: a small grey label for a kind, a source, a runner or a priority. Never a status. Style it with `tag.css`. */
export function Tag(options: TagOptions): ReactElement {
  return toReact(tagTree(options));
}
