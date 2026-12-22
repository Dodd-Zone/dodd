'use client';
import { useId, useLayoutEffect, useRef, type ChangeEvent, type ComponentPropsWithRef, type MouseEvent, type ReactElement } from 'react';
import { spinnerTree } from '../button/spinner.ts';
import { ids, useField } from '../field/Field.tsx';
import { toReact } from '../react.ts';
import { textOr } from '../text.ts';

export interface SwitchProps extends Omit<ComponentPropsWithRef<'input'>, 'type' | 'role' | 'size' | 'children' | 'disabled'> {
  /** What is turned on or off; the switch's name. A Field around it can name it instead. */
  label?: string;
  /** The change is being saved. The switch stays where the host's `checked` puts it, and refuses a press. */
  busy?: boolean;
  busyLabel?: string;
  /** Why the change did not happen: "Could not turn on; reverted". An uncontrolled switch goes back by itself. */
  error?: string;
  /** Why it cannot be changed. There is no way to disable a switch without a reason. */
  disabledReason?: string;
}

/**
 * Switch: on or off, with what came of the last press beside it. `className` goes to the wrapper, every other prop to
 * the `<input>`. A busy or disabled switch keeps keyboard focus. Style it with `switch.css` and `button.css` (the spinner).
 */
export function Switch({ label, busy = false, busyLabel = 'Saving…', error, disabledReason, className, onChange, onClick, ...rest }: SwitchProps): ReactElement {
  const reason = disabledReason === undefined ? undefined : textOr(disabledReason, 'Cannot be changed here');
  const names = useField('Switch', { ...rest, 'aria-label': rest['aria-label'] ?? (label === undefined ? undefined : textOr(label, 'Unnamed switch')) });
  const own = useId();
  const control = useRef<HTMLSpanElement>(null);
  /** Where an uncontrolled switch was before its last change, until that change is known to have worked. */
  const before = useRef<boolean | null>(null);
  const controlled = rest.checked !== undefined;
  const failed = Boolean(error?.trim()) && !busy && !reason;
  const state = reason ? 'disabled' : busy ? 'busy' : failed ? 'error' : 'idle';
  const refused = state === 'disabled' || state === 'busy';

  useLayoutEffect(() => {
    if (!failed || before.current === null) return;
    const input = control.current?.querySelector('input');
    if (input && !controlled) input.checked = before.current;
    before.current = null;
  }, [failed, error, controlled]);

  const change = (e: ChangeEvent<HTMLInputElement>) => {
    // Not preventDefault on the click: React would still report a change, and miss the next one. A controlled input goes back by itself.
    if (refused) {
      if (!controlled) e.currentTarget.checked = !e.currentTarget.checked;
      return;
    }
    before.current = !e.currentTarget.checked;
    onChange?.(e);
  };
  const press = (e: MouseEvent<HTMLInputElement>) => (refused ? e.stopPropagation() : onClick?.(e));

  return (
    <span ref={control} className={className ? `dodd-switch ${className}` : 'dodd-switch'} data-state={state}>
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
