import type { ReactElement } from 'react';
import { toReact } from '../react.ts';
import { keyTree, type KeyOptions } from './tree.ts';

/** Key: the short name of a record, in grey mono; colour never tells projects apart. Style it with `key.css`. */
export function Key(options: KeyOptions): ReactElement {
  return toReact(keyTree(options));
}
