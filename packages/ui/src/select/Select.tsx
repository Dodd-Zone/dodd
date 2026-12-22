'use client';
import type { ReactElement } from 'react';
import { namesOf } from './options.ts';
import { SelectButton, type SelectBaseProps } from './SelectButton.tsx';

export interface SelectProps extends SelectBaseProps {
  /** Controlled: the chosen value, or `null` for none. A link can name several: the button then names them all, and the next choice takes their place. */
  value?: string | readonly string[] | null;
  /** Uncontrolled: chosen at first, and after a reset of the form around it. */
  defaultValue?: string;
  onValueChange?: (value: string) => void;
}

/** Select: one of several options. `className` goes to the wrapper, every other prop to the `<button>`. Style it with `select.css`, `text-field.css`, `button.css` and `focus.css`. */
export function Select({ value, defaultValue, onValueChange, ...rest }: SelectProps): ReactElement {
  return (
    <SelectButton
      component="Select"
      several={false}
      {...rest}
      // An empty list from a link is the option for "none", where there is one.
      value={Array.isArray(value) && !value.length ? '' : value}
      defaultValue={defaultValue}
      after={(values, pressed) => (values.length === 1 && values[0] === pressed ? values : [pressed])}
      onChosen={([next]) => onValueChange?.(next)}
      says={(values, label) => {
        const names = namesOf(values, rest.options).join(', ');
        return names && (
          <>
            {label === undefined ? null : <span data-part="between" aria-hidden="true">{': '}</span>}
            <span data-part="value" dir="auto">{names}</span>
          </>
        );
      }}
    />
  );
}
