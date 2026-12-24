import type { ReactElement } from 'react';
import { toReact } from '../react.ts';
import { valueWidgetTree, type ValueWidgetOptions } from './tree.ts';

/** Value widget: one fact at normal size, with its unit, when it was read and what its source says of it. Style it with `value-widget.css`, `button.css` and `status.css`. */
export function ValueWidget(options: ValueWidgetOptions): ReactElement {
  return toReact(valueWidgetTree(options));
}
