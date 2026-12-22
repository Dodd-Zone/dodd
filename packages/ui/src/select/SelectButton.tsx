import { useRef, type ComponentPropsWithRef, type MouseEvent, type ReactElement, type ReactNode } from 'react';
import { useField } from '../field/Field.tsx';
import { ownPresses, useMergedRef } from '../host-events.ts';
import { Icon } from '../icons/Icon.tsx';
import { textOf, textOr } from '../text.ts';
import { LOADING, useNames } from './options.ts';
import { useChosen } from './use-chosen.tsx';
import { useOptionList, type ListProps } from './use-option-list.tsx';

export interface SelectBaseProps extends ListProps, Omit<ComponentPropsWithRef<'button'>, 'type' | 'role' | 'children' | 'value' | 'defaultValue' | 'name' | 'onChange' | 'onSelect'> {
  /** Names it, in the button before what is chosen: "Status: Open". Leave it out in a Field, which names it already. */
  label?: string;
  /** Shown while nothing is chosen, where there is no `label`. */
  placeholder?: string;
  /** Posts what is chosen under this name with the form around it. */
  name?: string;
}

interface SelectButtonProps extends SelectBaseProps {
  component: string;
  several: boolean;
  value: unknown;
  defaultValue: unknown;
  /** The values after an option was pressed; the same ones when that changes nothing. */
  after: (values: string[], pressed: string) => string[];
  onChosen: (values: string[]) => void;
  /** What the button says after its `label`, from the names of what is chosen; nothing when nothing is chosen. */
  says: (names: string[], label: string | undefined, values: string[]) => ReactNode;
}

/** Names after each other, and "Loading…" once. */
export const inLine = (names: string[]): string => names.filter((n, i) => n !== LOADING || names.indexOf(n) === i).join(', ');

/** The button of a Select and of a Multi-select, with its list. */
export function SelectButton(props: SelectButtonProps): ReactElement {
  const {
    component, several, value, defaultValue, after, onChosen, says, options, label, name, disabled, loading, empty, open, defaultOpen, onOpenChange,
    placeholder, className, ref, onClick, onKeyDown, onKeyUp, ...rest
  } = props;
  const root = useRef<HTMLSpanElement>(null);
  const control = useRef<HTMLButtonElement>(null);
  const controlRef = useMergedRef(control, ref);
  const named = label === undefined ? undefined : textOr(label, 'Unnamed field');
  const names = useField(component, { ...rest, 'aria-label': textOf(rest['aria-label']) || (named ?? rest['aria-label']) });
  const { values, choose, posts } = useChosen({ value, defaultValue, name, disabled, form: rest.form }, control);
  const list = useOptionList({
    options, loading, empty, open, defaultOpen, onOpenChange, values, several, disabled, names, root, control,
    onPick: (pressed) => {
      const next = after(values, pressed);
      if (next === values) return;
      choose(next);
      onChosen(next);
    },
  });
  const said = says(useNames(options, loading)(values), named, values);
  return (
    <span ref={root} className={className ? `dodd-select ${className}` : 'dodd-select'} {...ownPresses} onBlur={list.onBlur}>
      <button
        {...rest}
        {...names}
        {...list.aria}
        ref={controlRef}
        type="button"
        disabled={disabled}
        className="dodd-input dodd-focus"
        data-part="control"
        data-none={said ? undefined : true}
        onClick={(e: MouseEvent<HTMLButtonElement>) => {
          onClick?.(e);
          if (!e.defaultPrevented) list.toggle(e);
        }}
        onKeyDown={(e) => { onKeyDown?.(e); list.onKeyDown(e); }}
        // Firefox turns the end of Space into a click, also when its start was handled.
        onKeyUp={(e) => { onKeyUp?.(e); if (e.key === ' ') e.preventDefault(); }}
      >
        <span data-part="line">
          {/* The name of the button says it already; the rest is its value. */}
          {named === undefined ? null : <span data-part="name" aria-hidden="true" dir="auto">{named}</span>}
          {said || (named === undefined ? <span data-part="value" dir="auto">{textOr(placeholder, 'Choose')}</span> : null)}
        </span>
        <Icon name="chevron-down" />
      </button>
      {posts}
      {list.view()}
    </span>
  );
}
