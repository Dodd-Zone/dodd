'use client';
import type { ReactElement } from 'react';
import { namesOf, valueOf } from '../select/options.ts';
import { SelectButton, type SelectBaseProps } from '../select/SelectButton.tsx';

export interface MultiSelectProps extends SelectBaseProps {
  /** Controlled: the chosen values. */
  value?: readonly string[];
  /** Uncontrolled: chosen at first, and after a reset of the form around it. */
  defaultValue?: readonly string[];
  onValueChange?: (values: string[]) => void;
}

/** Multi-select: several of the options, with their number in the button: "Type · 3". Its list stays open. `className` and the CSS are as for Select. */
export function MultiSelect({ value, defaultValue, onValueChange, ...rest }: MultiSelectProps): ReactElement {
  return (
    <SelectButton
      component="MultiSelect"
      several
      {...rest}
      value={value}
      defaultValue={defaultValue}
      after={(values, pressed) => (values.includes(pressed) ? values.filter((v) => v !== pressed) : [...values, pressed])}
      onChosen={(next) => onValueChange?.(next)}
      says={(values, label) => {
        const names = namesOf(values, rest.options);
        if (!names.length) return null;
        if (label === undefined) return <span data-part="value" dir="auto">{names.join(', ')}</span>;
        const all = rest.options.length > 0 && rest.options.every((o) => values.includes(valueOf(o)));
        return (
          <>
            <span data-part="between" aria-hidden="true">{all ? ' · All ' : ' · '}</span>
            <span data-part="count" aria-hidden="true">{names.length}</span>
            <span data-part="spoken">{all ? `All ${names.length} chosen` : `${names.length} chosen: ${names.join(', ')}`}</span>
          </>
        );
      }}
    />
  );
}
