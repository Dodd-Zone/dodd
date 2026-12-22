import { useId, useLayoutEffect, useRef, useState, type ChangeEvent, type ComponentPropsWithRef, type FocusEvent, type KeyboardEvent, type MouseEvent, type ReactElement, type ReactNode } from 'react';
import { ids, useField, useFieldLabel } from '../field/Field.tsx';
import { ownPresses, useMergedRef } from '../host-events.ts';
import { Icon } from '../icons/Icon.tsx';
import type { IconName } from '../icons/svg.ts';
import { refuseSecondPress } from '../second-press.ts';
import { Popup } from '../select/Popup.tsx';
import { useChosen } from '../select/use-chosen.tsx';
import { textOf, textOr } from '../text.ts';
import { showListAt } from '../tooltip/place.ts';
import { useFormReset } from '../use-form-reset.ts';
import { useLostFocus } from '../use-lost-focus.ts';
import { useOpen, type OpenProps } from '../use-open.ts';
import { usePhone, usePopover } from '../use-popover.ts';

export interface TypedValueProps extends Omit<ComponentPropsWithRef<'input'>, 'type' | 'role' | 'size' | 'value' | 'defaultValue' | 'onChange' | 'readOnly' | 'min' | 'max' | 'step'> {
  /** Controlled. '' or `null` is none. */
  value?: string | null;
  /** Uncontrolled: at first, and after a reset of the form around it. */
  defaultValue?: string;
  /** Called once what was typed or picked is finished: on Enter, on going on, or with the pick. '' is none. */
  onValueChange?: (value: string) => void;
}

/** What the panel of a field works with. */
export interface Panel {
  /** The value that the text stands for right now, '' for none. */
  draft: string;
  /** The field may be left empty. */
  optional: boolean;
  /** Changes the text as typing does: the value follows when somebody goes on. */
  type: (text: string) => void;
  /** Takes a value and closes. */
  pick: (value: string, press?: MouseEvent) => void;
}

interface TypedFieldProps extends TypedValueProps, OpenProps {
  component: string;
  /** Stands before the value and names the field. */
  label?: string;
  /** The value of a text, or `null` when it can't be read. It must read every value too. */
  parse: (text: string) => string | null;
  /** The text of a value. */
  show?: (value: string) => string;
  /** Said under the field when the text can't be read. */
  unreadable: string;
  icon?: IconName;
  /** Before the text, for the value that it stands for. */
  lead?: (draft: string) => ReactNode;
  /** The value is read letter by letter. */
  mono?: boolean;
  /** The value needs attention: amber. */
  attention?: boolean;
  /** What opens under it. The element with `data-current` takes the focus on an arrow key. */
  panel?: (panel: Panel) => ReactNode;
}

/** A value that is typed as text, and picked too where there is a `panel`: the base of Date picker, Time picker and Colour field. */
export function TypedField(props: TypedFieldProps): ReactElement {
  const {
    component, value, defaultValue, onValueChange, label, parse, show = (v) => v, unreadable, icon, lead, mono, attention, panel, name, disabled,
    open: _open, defaultOpen: _defaultOpen, onOpenChange: _onOpenChange, className, ref, onKeyDown, onClick, ...rest
  } = props;
  const root = useRef<HTMLDivElement>(null);
  const control = useRef<HTMLInputElement>(null);
  const popup = useRef<HTMLElement>(null);
  const controlRef = useMergedRef(control, ref);
  const id = useId();
  const field = useFieldLabel();
  const phone = usePhone();
  const [asked, setOpen] = useOpen(props);
  const open = asked && !disabled && Boolean(panel);
  const named = label === undefined ? undefined : textOr(label, 'Unnamed field');
  const names = useField(component, { ...rest, 'aria-label': textOf(rest['aria-label']) || (named ?? rest['aria-label']) });

  const { values, choose, posts } = useChosen({ value: value === undefined ? undefined : textOf(value), defaultValue: textOf(defaultValue), name, disabled, form: rest.form }, control);
  const current = values[0] ?? '';
  /** What is typed. Null while nobody types: then the field shows its value. */
  const [text, setText] = useState<string | null>(null);
  const [refused, setRefused] = useState(false);
  const write = (next: string | null) => {
    setText(next);
    setRefused(false);
  };
  useFormReset(control, () => write(null));
  // Another value from the host takes the place of what is being typed.
  const [seen, setSeen] = useState(current);
  if (seen !== current) {
    setSeen(current);
    write(null);
  }
  const read = (typed: string) => (typed.trim() ? parse(typed) : '');
  const wrong = text === null ? read(current) === null : refused;
  // A text that can't be read is no value: a form around it is not sent with the one from before.
  useLayoutEffect(() => { control.current?.setCustomValidity(refused ? unreadable : ''); }, [refused, unreadable]);

  const take = (next: string) => {
    write(null);
    if (next === current) return;
    choose([next]);
    onValueChange?.(next);
  };
  /** Makes the text the value. One that can't be read stays, with the reason. */
  const finish = (): boolean => {
    if (text === null) return true;
    const next = read(text);
    if (next === null) setRefused(true);
    else take(next);
    return next !== null;
  };

  const goIn = () => popup.current?.querySelector<HTMLElement>('[data-current]')?.focus({ preventScroll: true });
  const entering = useRef(false);
  const shut = () => {
    if (!open) return;
    const inside = popup.current?.contains(document.activeElement);
    if (popup.current instanceof HTMLDialogElement) popup.current.close(); // the page takes no focus before
    if (inside) control.current?.focus({ preventScroll: true });
    setOpen(false);
  };
  const leave = () => {
    finish();
    shut();
  };
  /** Escape or Back: the value from before, and closed. */
  const giveUp = () => {
    write(null);
    shut();
  };
  usePopover(open && !phone, {
    show: () => {
      if (!popup.current || !control.current?.parentElement) return;
      const hide = showListAt(popup.current, control.current.parentElement);
      if (entering.current) goIn();
      entering.current = false;
      return hide;
    },
    owns: (node) => [root.current, ...Array.from(control.current?.labels ?? [])].some((el) => el?.contains(node)),
    onPressOutside: leave,
    onCloseRequest: giveUp,
  });
  // In a sheet also after a press, so that no keyboard covers it. Not where the sheet kept the focus, see there.
  useLayoutEffect(() => { if (open && phone && popup.current !== document.activeElement) goIn(); }, [open, phone]);
  const lostFocus = useLostFocus(() => control.current);

  /** Escape, wherever the focus is. */
  const undo = (e: KeyboardEvent): boolean => {
    if (e.key !== 'Escape' || (!open && text === null)) return false;
    giveUp();
    return true;
  };
  const typing = {
    type: 'text',
    dir: 'auto',
    autoComplete: 'off',
    spellCheck: false,
    value: text ?? show(current),
    onChange: (e: ChangeEvent<HTMLInputElement>) => {
      e.stopPropagation(); // a text on its way is no change of the form around it; the value is
      write(e.target.value);
    },
    onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => {
      if (e.currentTarget === control.current) onKeyDown?.(e);
      if (e.defaultPrevented || e.nativeEvent.isComposing || e.ctrlKey || e.metaKey) return;
      if (panel && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        entering.current = !open;
        if (open) goIn();
        else setOpen(true);
      } else if (e.key === 'Enter') {
        const done = finish();
        shut();
        if (done && !open) return; // and the form is sent
      } else if (e.key === 'Tab') return open && phone ? undefined : leave(); // the focus is here now, so it goes on past what is open
      else if (!undo(e)) return;
      e.preventDefault();
      e.stopPropagation();
    },
  } as const;

  const press = (e: MouseEvent<HTMLElement>) => {
    const input = control.current;
    if (!input || input.matches(':disabled') || (open && e.target === input)) return; // the press puts the cursor somewhere
    if (!panel) return e.target === input ? undefined : input.focus();
    refuseSecondPress(e.nativeEvent);
    if (open) return leave();
    input.focus();
    if (text === null) input.select(); // typing takes the place of the value
    setOpen(true);
  };
  const leavePress = (e: MouseEvent) => {
    refuseSecondPress(e.nativeEvent);
    leave();
  };
  const draft = (text === null ? read(current) : read(text)) ?? '';
  const errorId = `${id}-error`;

  return (
    <div
      ref={root}
      className={`dodd-combobox dodd-typed${className ? ` ${className}` : ''}`}
      {...ownPresses}
      onBlur={(e: FocusEvent) => {
        // Another window took the focus: it comes back to where it was.
        const away = !e.relatedTarget && e.target === document.activeElement;
        if (!away && !root.current?.contains(e.relatedTarget)) leave();
      }}
    >
      <div
        className="dodd-input"
        data-part="frame"
        data-mono={mono || undefined}
        data-attention={(attention && Boolean(current) && text === null) || undefined}
        onMouseDown={(e) => { if (e.target !== control.current) e.preventDefault(); }}
        onClick={press}
      >
        {lead?.(draft)}
        {named === undefined ? null : <span data-part="name" aria-hidden="true" dir="auto">{named}</span>}
        <input
          {...rest}
          {...names}
          {...typing}
          {...(panel ? { role: 'combobox', 'aria-haspopup': 'dialog', 'aria-expanded': open, 'aria-controls': open ? id : undefined } as const : {})}
          ref={controlRef}
          disabled={disabled}
          // On a phone the sheet has a field to type into, so no keyboard comes for this one.
          inputMode={panel && phone ? 'none' : rest.inputMode}
          className="dodd-focus"
          data-part="control"
          aria-invalid={wrong || names['aria-invalid']}
          aria-describedby={ids(names['aria-describedby'], wrong && errorId)}
          onClick={onClick}
        />
        {icon ? <Icon name={icon} /> : null}
      </div>
      {wrong ? <span id={errorId} data-part="error" role="alert">{unreadable}</span> : null}
      {posts}
      {open && panel ? (
        <Popup
          popup={popup}
          id={id}
          role="dialog"
          aria-label={names['aria-label']}
          aria-labelledby={names['aria-label'] ? undefined : (names['aria-labelledby'] ?? field?.id)}
          phone={phone}
          title={named ?? field?.label ?? textOr(rest['aria-label'], 'Choose')}
          done="Done"
          onClose={(press) => (press ? leavePress(press) : giveUp())}
          {...lostFocus}
          onKeyDown={(e) => {
            if (e.ctrlKey || e.metaKey || e.key === 'Tab') return;
            if (!e.defaultPrevented && undo(e)) e.preventDefault();
            e.stopPropagation(); // the letters of this panel are no shortcuts of the page
          }}
        >
          {phone ? <input {...typing} className="dodd-input dodd-focus" data-part="search" data-mono={mono || undefined} aria-label={names['aria-label'] ?? 'Type it'} /> : null}
          {panel({
            draft,
            optional: !rest.required && !names['aria-required'],
            type: write,
            pick: (next, e) => {
              if (e) refuseSecondPress(e.nativeEvent); // the second click of a double click would hit what was under the panel
              shut();
              take(next);
            },
          })}
        </Popup>
      ) : null}
    </div>
  );
}
