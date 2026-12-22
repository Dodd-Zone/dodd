import type { ReactElement } from 'react';
import { toReact } from '../react.ts';
import { valueWidgetTree, type ValueWidgetOptions } from './tree.ts';

/** Value widget: one fact at normal size, with its unit and when it was read. Style it with `value-widget.css` and `button.css`. */
export function ValueWidget(options: ValueWidgetOptions): ReactElement {
  return toReact(valueWidgetTree(options));
}
