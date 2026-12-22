'use client';
import type { ComponentPropsWithRef, KeyboardEvent, MouseEvent, ReactElement } from 'react';
import { useField } from '../field/Field.tsx';
import { toReact } from '../react.ts';
import { textOf, textOr } from '../text.ts';
import { useTooltip } from '../tooltip/Tooltip.tsx';
import { searchFieldTree, type SearchFieldOptions } from './tree.ts';

export interface SearchFieldProps extends Partial<SearchFieldOptions>, Omit<ComponentPropsWithRef<'input'>, keyof SearchFieldOptions | 'type' | 'size' | 'results'> {}

/** Empties the input the way typing does, so `onChange` fires and a controlled value follows. React watches the node's own `value`; the prototype's goes around it. */
function clear(input: HTMLInputElement): void {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')?.set?.call(input, '');
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.focus();
}

/** Search field: `label` (or a Field) names it, every other prop goes to the `<input>`. Style it with `search-field.css`, `text-field.css` and `tooltip.css`. */
export function SearchField({ label, placeholder, results, className, onKeyDown, ...rest }: SearchFieldProps): ReactElement {
  const names = useField('SearchField', { ...rest, 'aria-label': textOf(rest['aria-label']) || (label === undefined ? rest['aria-label'] : textOr(label, 'Search')) });
  const { root, tip } = useTooltip();
  const keys = (e: KeyboardEvent<HTMLInputElement>) => {
    onKeyDown?.(e);
    if (e.key !== 'Escape' || e.defaultPrevented || e.nativeEvent.isComposing || !e.currentTarget.value || e.currentTarget.readOnly) return;
    // Handled here: the dialog around the field closes on the next Escape, once the field is empty.
    e.preventDefault();
    e.stopPropagation();
    clear(e.currentTarget);
  };
  const press = (e: MouseEvent<HTMLButtonElement>) => {
    const input = e.currentTarget.closest('.dodd-search')?.querySelector('input');
    if (input) clear(input);
  };
  return toReact(searchFieldTree({ label, placeholder, results, className }), {
    parts: { control: { ...rest, ...names, onKeyDown: keys }, clear: root, button: { onClick: press }, tip: { ref: tip } },
  });
}
