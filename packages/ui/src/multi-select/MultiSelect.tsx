'use client';
import type { ReactElement } from 'react';
import { valueOf } from '../select/options.ts';
import { inLine, SelectButton, type SelectBaseProps } from '../select/SelectButton.tsx';

export interface MultiSelectProps extends SelectBaseProps {
  /** Controlled: the chosen values. */
  value?: readonly string[];
  /** Uncontrolled: chosen at first, and after a reset of the form around it. */
  defaultValue?: readonly string[];
  /** For a filter: the words for "nothing chosen", such as "All". They stand in the button and are the first option, which takes every choice away. */
  none?: string;
  onValueChange?: (values: string[]) => void;
}

/** Multi-select: several of the options, with their number in the button: "Type · 3", and the name of a single one: "Type: Review". Its list stays open. `className` and the CSS are as for Select. */
export function MultiSelect({ value, defaultValue, none, options: given, onValueChange, ...rest }: MultiSelectProps): ReactElement {
  const options = none === undefined ? given : [{ value: '', label: none }, ...given];
  /** Nothing chosen is the option for it, where there is one. */
  const orNone = <V extends readonly string[] | undefined>(values: V) => (none !== undefined && values && !values.length ? [''] : values);
  return (
    <SelectButton
      component="MultiSelect"
      several
      {...rest}
      options={options}
      value={orNone(value)}
      defaultValue={orNone(defaultValue ?? (none === undefined ? undefined : []))}
      after={(values, pressed) => (none !== undefined && pressed === '' ? [''] : orNone(values.includes(pressed) ? values.filter((v) => v !== pressed) : [...values.filter((v) => none === undefined || v), pressed]))}
      onChosen={(next) => onValueChange?.(none === undefined ? next : next.filter(Boolean))}
      says={(names, label, values) => {
        if (!names.length) return null;
        if (label === undefined) return <span data-part="value" dir="auto">{inLine(names)}</span>;
        // One is named, as in a Select.
        if (names.length === 1) return <><span data-part="between" aria-hidden="true">{': '}</span><span data-part="value" dir="auto">{names[0]}</span></>;
        const all = given.length > 0 && given.every((o) => values.includes(valueOf(o)));
        return (
          <>
            <span data-part="between" aria-hidden="true">{all ? ' · All ' : ' · '}</span>
            <span data-part="count" aria-hidden="true">{names.length}</span>
            <span data-part="spoken">{all ? `All ${names.length} chosen` : `${names.length} chosen: ${inLine(names)}`}</span>
          </>
        );
      }}
    />
  );
}
