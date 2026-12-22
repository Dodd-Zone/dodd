'use client';
import { useId, type ChangeEvent, type ComponentPropsWithRef, type MouseEvent, type ReactElement } from 'react';
import { spinnerTree } from '../button/spinner.ts';
import { ids, useField } from '../field/Field.tsx';
import { ownPresses } from '../host-events.ts';
import { toReact } from '../react.ts';
import { textOf, textOr } from '../text.ts';

interface SwitchBase extends Omit<ComponentPropsWithRef<'input'>, 'type' | 'role' | 'size' | 'children' | 'disabled' | 'checked' | 'defaultChecked'> {
  /** What is turned on or off; the switch's name. A Field around it can name it instead. */
  label?: string;
  /** Why it cannot be changed. There is no way to disable a switch without a reason. */
  disabledReason?: string;
}
/** Saves when pressed: the host says what is true, and what became of the last press. */
interface ControlledSwitch extends SwitchBase {
  checked: boolean;
  defaultChecked?: undefined;
  /** The change is being saved. The switch stays where `checked` puts it, and refuses a press. */
  busy?: boolean;
  busyLabel?: string;
  /** Why the change did not happen: "Could not turn on; reverted". The host leaves or puts `checked` back. */
  error?: string;
}
/** A plain input of a form: only the browser knows its state, so there is nothing to be busy with or to take back. */
interface FormSwitch extends SwitchBase {
  checked?: undefined;
  defaultChecked?: boolean;
  busy?: undefined;
  busyLabel?: undefined;
  error?: undefined;
}
export type SwitchProps = ControlledSwitch | FormSwitch;

/**
 * Switch: on or off. With `checked` it shows the host's state, and what came of the last press beside it. `className` goes to the wrapper, every other prop to
 * the `<input>`. A busy or disabled switch keeps keyboard focus. Style it with `switch.css` and `button.css` (the spinner).
 */
export function Switch({ label, busy = false, busyLabel = 'Saving…', error, disabledReason, className, onChange, onClick, ...rest }: SwitchProps): ReactElement {
  const reason = disabledReason === undefined ? undefined : textOr(disabledReason, 'Cannot be changed here');
  const names = useField('Switch', { ...rest, 'aria-label': textOf(rest['aria-label']) || (label === undefined ? rest['aria-label'] : textOr(label, 'Unnamed switch')) });
  const own = useId();
  const failed = Boolean(error?.trim()) && !busy && !reason;
  const state = reason ? 'disabled' : busy ? 'busy' : failed ? 'error' : 'idle';
  const refused = state === 'disabled' || state === 'busy';

  const change = (e: ChangeEvent<HTMLInputElement>) => {
    // Not preventDefault on the click: React would still report a change, and miss the next one. A controlled input goes back by itself.
    if (refused) {
      e.stopPropagation(); // nothing changed for the form around it either
      if (rest.checked === undefined) e.currentTarget.checked = !e.currentTarget.checked;
      return;
    }
    onChange?.(e);
  };
  const press = (e: MouseEvent<HTMLInputElement>) => (refused ? e.stopPropagation() : onClick?.(e));

  return (
    <span className={className ? `dodd-switch ${className}` : 'dodd-switch'} data-state={state} {...ownPresses}>
      <label data-part="target">
        <input
          {...rest}
          {...names}
          type="checkbox"
          role="switch"
          className="dodd-focus"
          data-part="control"
          aria-disabled={refused || undefined}
          aria-describedby={ids(names['aria-describedby'], failed && `${own}-error`, reason && `${own}-reason`)}
          onChange={change}
          onClick={press}
        />
        {/* The role says "on" or "off" already. CSS shows the right word, so it also follows a form's reset. */}
        {state === 'idle' ? <span data-part="state" aria-hidden="true"><span data-part="on">On</span><span data-part="off">Off</span></span> : null}
      </label>
      {/* Always there, so that the words are announced when it fills. */}
      <span data-part="busy" role="status">{state === 'busy' ? <>{toReact(spinnerTree)}<span>{busyLabel}</span></> : null}</span>
      {failed ? <span id={`${own}-error`} data-part="error" role="alert" dir="auto">{error}</span> : null}
      {reason ? <span id={`${own}-reason`} data-part="reason" dir="auto">{reason}</span> : null}
    </span>
  );
}
