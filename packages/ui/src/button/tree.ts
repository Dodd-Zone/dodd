import { el, type Attrs, type El } from '../markup.ts';
import { spinnerTree } from './spinner.ts';

/** A button with a text, as `<Button>` draws it, for the plain form of the components that hold one. What a press does is the host's script. */
export function buttonTree(label: string, { busy = false, busyLabel, name }: { busy?: boolean; busyLabel?: string; /** A longer name; it must contain the label. */ name?: string } = {}): El {
  const hidden = (on: boolean): Attrs => (on ? [['aria-hidden', 'true']] : []);
  const showsBusy = busy && Boolean(busyLabel);
  return el('span', [['class', 'dodd-button'], ['data-variant', 'secondary'], ['data-size', 'control'], ['data-content', 'text'], ['data-state', busy ? 'busy' : 'idle']], [
    el('button', [['type', 'button'], ['class', 'dodd-focus'], ['data-part', 'control'], ...(name && name !== label && !showsBusy ? [['aria-label', name] as const] : []), ...(busy ? ([['aria-busy', 'true'], ['aria-disabled', 'true']] as const) : [])], [
      el('span', [['data-part', 'content'], ...hidden(showsBusy)], [el('span', [['data-part', 'label']], label)]),
      ...(busy || busyLabel ? [el('span', [['data-part', 'busy'], ...hidden(!showsBusy)], [spinnerTree, ...(busyLabel ? [el('span', [], busyLabel)] : [])])] : []),
    ]),
  ]);
}
