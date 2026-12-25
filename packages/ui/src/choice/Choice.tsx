'use client';
import { useId, type ComponentPropsWithRef, type ReactElement, type ReactNode } from 'react';
import { ids, useField, useGroupError } from '../field/Field.tsx';
import { ownPresses } from '../host-events.ts';
import { Icon } from '../icons/Icon.tsx';
import { textOr } from '../text.ts';
import { choiceLabel, Options, type Option, type OptionsProps } from './Options.tsx';

export interface CheckboxProps extends Pick<Option, 'tag' | 'more'>, Omit<ComponentPropsWithRef<'input'>, 'type' | 'size' | 'children'> {
  /** What is ticked; the checkbox's name. */
  label: string;
}

/** Checkbox with its label. `className` goes to the label around both, every other prop to the `<input>`. Style it with `choice.css`. */
export function Checkbox({ label, tag, more, className, ...rest }: CheckboxProps): ReactElement {
  const error = useGroupError();
  const said = choiceLabel(useId(), textOr(label, 'Unnamed'), { tag, more });
  return (
    <label className={className ? `dodd-choice ${className}` : 'dodd-choice'} {...ownPresses}>
      <span data-part="box">
        <input
          {...said.names}
          {...rest}
          type="checkbox"
          className="dodd-focus"
          data-part="control"
          aria-invalid={rest['aria-invalid'] ?? (error ? true : undefined)}
          aria-describedby={ids(said.names['aria-describedby'], rest['aria-describedby'], error)}
        />
        <Icon name="check" />
      </span>
      {said.label}
    </label>
  );
}

export interface CheckboxGroupProps extends ComponentPropsWithRef<'div'> {
  /** Checkboxes. */
  children: ReactNode;
}

/** Several checkboxes under one name: the Field's, which needs `group`, or an `aria-label`. */
export function CheckboxGroup({ children, className, ...rest }: CheckboxGroupProps): ReactElement {
  // A group may not be invalid or required; its checkboxes carry the error.
  const { 'aria-invalid': _invalid, 'aria-required': _required, ...names } = useField('CheckboxGroup', rest, 'group');
  return <div {...rest} {...names} role="group" className={className ? `dodd-choices ${className}` : 'dodd-choices'}>{children}</div>;
}

export type RadioGroupProps = OptionsProps;

/** Radio group: one of several options, one under the other. Style it with `choice.css`. */
export function RadioGroup({ className, ...props }: RadioGroupProps): ReactElement {
  return <Options component="RadioGroup" className={className ? `dodd-choices ${className}` : 'dodd-choices'} option="dodd-choice" {...props} />;
}
