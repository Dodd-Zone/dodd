'use client';
import { useId, type ChangeEvent, type ComponentPropsWithRef, type ReactElement } from 'react';
import { useField } from '../field/Field.tsx';
import { textOr } from '../text.ts';

export interface Option {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface OptionsProps extends Omit<ComponentPropsWithRef<'div'>, 'children' | 'defaultValue' | 'role'> {
  options: readonly Option[];
  /** Controlled: the chosen value, or null for none. */
  value?: string | null;
  /** Uncontrolled: chosen at first and, with a `name`, after a reset of the form around it. */
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  /** Posts the chosen value under this name with the form around it. */
  name?: string;
  disabled?: boolean;
}

/**
 * One choice among options, as native radio buttons: the browser moves with the arrow keys, keeps one tab stop and
 * posts the value. Radio group and Choice chips are two looks of this.
 */
export function Options({ component, option, options, value, defaultValue, onValueChange, name, disabled, ...rest }: OptionsProps & { component: string; option: string }): ReactElement {
  const own = useId();
  const names = useField(component, rest, 'group');
  const is = (v: string, chosen: unknown) => typeof chosen === 'string' && v === chosen;
  const seen = new Map<string, number>();
  return (
    <div {...rest} {...names} role="radiogroup">
      {options.map((o) => {
        const v = o.value ?? '';
        const nth = (seen.get(v) ?? 0) + 1;
        seen.set(v, nth);
        return (
          // The value is the key: the browser holds the choice in the input, which has to stay with its option when the list changes.
          <label key={`${nth} ${v}`} className={option}>
            <span data-part="box">
              <input
                type="radio"
                className="dodd-focus"
                data-part="control"
                // Radio buttons need a shared name to be one group. Without a name from the host they belong to no form, so nothing odd is posted.
                name={name ?? own}
                form={name ? undefined : `${own}-none`}
                value={v}
                disabled={disabled || o.disabled}
                {...(value === undefined ? { defaultChecked: is(v, defaultValue) } : { checked: is(v, value) })}
                onChange={(e: ChangeEvent<HTMLInputElement>) => onValueChange?.(e.target.value)}
              />
            </span>
            <span data-part="label" dir="auto">{textOr(o.label, textOr(o.value, 'Unnamed'))}</span>
          </label>
        );
      })}
    </div>
  );
}
