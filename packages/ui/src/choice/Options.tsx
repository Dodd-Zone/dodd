'use client';
import { useId, useLayoutEffect, useRef, type ChangeEvent, type ComponentPropsWithRef, type ReactElement, type ReactNode } from 'react';
import { useField } from '../field/Field.tsx';
import { useMergedRef } from '../host-events.ts';
import { textOr } from '../text.ts';
import { useFormReset } from '../use-form-reset.ts';

export interface Option {
  value: string;
  label: string;
  disabled?: boolean;
  /** Stands beside the label and belongs to the name, such as a Tag. */
  tag?: ReactNode;
  /** What there is to know about it, under the label. It is read out after the name. No control: a press on it chooses the option. */
  more?: ReactNode;
}

/** The label of one choice, and the names for its input. Without a `tag` or `more` it is the plain text, and the label around both names the input. */
export function choiceLabel(id: string, text: string, { tag, more }: Pick<Option, 'tag' | 'more'>): { label: ReactElement; names: { 'aria-labelledby'?: string; 'aria-describedby'?: string } } {
  if (!tag && !more) return { label: <span data-part="label" dir="auto">{text}</span>, names: {} };
  return {
    label: (
      <span data-part="label" data-rich="">
        <span id={`${id}-name`} data-part="name"><span dir="auto">{text}</span>{tag ? <> {tag}</> : null}</span>
        {more ? <span id={`${id}-more`} data-part="more">{more}</span> : null}
      </span>
    ),
    names: { 'aria-labelledby': `${id}-name`, 'aria-describedby': more ? `${id}-more` : undefined },
  };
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
 * Uncontrolled, the browser holds the choice, and it checks a radio button of `defaultValue` when that is added. This keeps what somebody
 * picked before. Returns the ref of the group and what to call with the picked button.
 */
function useKeptPick() {
  const group = useRef<HTMLDivElement>(null);
  const picked = useRef<HTMLInputElement | null>(null);
  const first = useRef<HTMLInputElement | null>(null);
  useLayoutEffect(() => {
    const now = Array.from(group.current?.querySelectorAll('input') ?? []).find((i) => i.defaultChecked) ?? null;
    const arrived = now !== first.current;
    first.current = now;
    if (!picked.current?.isConnected) picked.current = null;
    else if (now && arrived) picked.current.checked = true;
  });
  useFormReset(group, () => { picked.current = null; });
  return { group, keep: (input: HTMLInputElement) => { picked.current = input; } };
}

/**
 * One choice among options, as native radio buttons: the browser moves with the arrow keys, keeps one tab stop and
 * posts the value. Radio group and Choice chips are two looks of this.
 */
export function Options({ component, option, options, value, defaultValue, onValueChange, name, disabled, ref, ...rest }: OptionsProps & { component: string; option: string }): ReactElement {
  const own = useId();
  const names = useField(component, rest, 'group');
  const { group, keep } = useKeptPick();
  const groupRef = useMergedRef(group, ref);
  const is = (v: string, chosen: unknown) => typeof chosen === 'string' && v === chosen;
  const seen = new Map<string, number>();
  return (
    <div {...rest} {...names} ref={groupRef} role="radiogroup">
      {options.map((o, i) => {
        const v = o.value ?? '';
        const nth = (seen.get(v) ?? 0) + 1;
        seen.set(v, nth);
        const { label, names: said } = choiceLabel(`${own}-${i}`, textOr(o.label, textOr(o.value, 'Unnamed')), o);
        return (
          // The value is the key: the browser holds the choice in the input, which has to stay with its option when the list changes.
          <label key={`${nth} ${v}`} className={option}>
            <span data-part="box">
              <input
                {...said}
                type="radio"
                className="dodd-focus"
                data-part="control"
                // Radio buttons need a shared name to be one group. Without a name from the host they belong to no form, so nothing odd is posted.
                name={name ?? own}
                form={name ? undefined : `${own}-none`}
                value={v}
                disabled={disabled || o.disabled}
                {...(value === undefined ? { defaultChecked: is(v, defaultValue) } : { checked: is(v, value) })}
                onChange={(e: ChangeEvent<HTMLInputElement>) => {
                  if (value === undefined) keep(e.target);
                  onValueChange?.(e.target.value);
                }}
              />
            </span>
            {label}
          </label>
        );
      })}
    </div>
  );
}
