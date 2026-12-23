'use client';
import { useId, useRef, useState, type ChangeEvent, type ComponentPropsWithRef, type KeyboardEvent, type MouseEvent, type ReactElement } from 'react';
import { ids, useField } from '../field/Field.tsx';
import { ownPresses, useMergedRef } from '../host-events.ts';
import { Icon } from '../icons/Icon.tsx';
import { refuseSecondPress } from '../second-press.ts';
import { matching, useNames, valueOf } from '../select/options.ts';
import { inLine } from '../select/SelectButton.tsx';
import { useChosen } from '../select/use-chosen.tsx';
import { useOptionList, type ListProps } from '../select/use-option-list.tsx';
import { textOf, textOr } from '../text.ts';

interface ComboboxBase extends ListProps, Omit<ComponentPropsWithRef<'input'>, 'type' | 'role' | 'size' | 'multiple' | 'value' | 'defaultValue' | 'onChange' | 'readOnly'> {}
interface OneChoice extends ComboboxBase {
  multiple?: false;
  /** Controlled: the chosen value, or `null` for none. */
  value?: string | null;
  /** Uncontrolled: chosen at first, and after a reset of the form around it. */
  defaultValue?: string;
  /** `null` when somebody emptied the text and went on. */
  onValueChange?: (value: string | null) => void;
}
interface SeveralChoices extends ComboboxBase {
  multiple: true;
  value?: readonly string[];
  defaultValue?: readonly string[];
  onValueChange?: (values: string[]) => void;
}
export type ComboboxProps = OneChoice | SeveralChoices;

/**
 * Combobox: a choice among many options, found by typing. It only chooses: a text that is no option is not taken. With `multiple` what is
 * chosen stands in it as chips. `className` goes to the wrapper, every other prop to the `<input>`. Style it with `combobox.css`,
 * `select.css`, `sheet.css`, `text-field.css`, `button.css` and `focus.css`.
 */
export function Combobox(props: ComboboxProps): ReactElement {
  const {
    multiple = false, options, value, defaultValue, onValueChange: _changed, name, disabled, loading, empty, open, defaultOpen, onOpenChange, placeholder,
    className, ref, onKeyDown, onClick, ...rest
  } = props;
  const root = useRef<HTMLDivElement>(null);
  const control = useRef<HTMLInputElement>(null);
  const inSheet = useRef<HTMLInputElement>(null);
  const controlRef = useMergedRef(control, ref);
  const spoken = useId();
  const names = useField('Combobox', rest);
  /** What is typed. Null while nobody types: then the field shows what is chosen. */
  const [text, setText] = useState<string | null>(null);
  const { values, choose, posts } = useChosen({ value, defaultValue, name, disabled, form: rest.form }, control);
  const change = (next: string[]) => {
    choose(next);
    if (props.multiple) props.onValueChange?.(next);
    else props.onValueChange?.(next[0] ?? null);
  };
  const namesOf = useNames(options, loading);
  const without = (gone: string) => values.filter((v) => v !== gone);

  const list = useOptionList({
    options: text === null ? options : matching(options, text),
    loading, empty: options.length ? 'No matches' : empty,
    open, defaultOpen, onOpenChange, values, several: multiple, disabled, names, root, control, search: inSheet, narrowed: Boolean(text?.trim()),
    onPick: (pressed) => {
      setText(null);
      if (multiple) change(values.includes(pressed) ? without(pressed) : [...values, pressed]);
      else if (values.length !== 1 || values[0] !== pressed) change([pressed]);
    },
    onClosed: (how) => {
      setText(null);
      if (how === 'leave' && !list.phone && !multiple && text !== null && !text.trim() && values.length) change([]);
    },
    // In a sheet an emptied text only looks for something else: nobody sees what "Close" would do with it.
    onClear: multiple || !values.length || rest.required || names['aria-required'] ? undefined : () => change([]),
  });

  // The host closed the list, or refused to open it: what was typed goes with it.
  if (!list.open && text !== null) setText(null);

  /** The same for the field in the page and the one in a sheet. */
  const typing = {
    ...list.aria,
    'aria-autocomplete': 'list',
    type: 'text',
    dir: 'auto',
    autoComplete: 'off',
    spellCheck: false,
    placeholder: placeholder ?? (multiple ? 'Add…' : 'Search'),
    value: text ?? (multiple ? '' : inLine(namesOf(values))),
    onChange: (e: ChangeEvent<HTMLInputElement>) => {
      e.stopPropagation(); // looking for something is no change of the form around it; a choice is
      setText(e.target.value);
      if (list.open) list.restart();
      else list.openList();
    },
    onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => {
      onKeyDown?.(e);
      // Not while the key is held down, which is how the text before it was emptied, and not in a sheet, which covers the chips.
      if (e.key === 'Backspace' && multiple && e.currentTarget === control.current && !e.defaultPrevented && !e.repeat && !e.currentTarget.value && values.length) change(values.slice(0, -1));
      list.onKeyDown(e);
    },
  } as const;

  const press = (e: MouseEvent<HTMLElement>) => {
    const input = control.current;
    if (!input || input.matches(':disabled') || (e.target as Element).closest('button')) return; // also by a fieldset around it
    if (list.open && e.target === input) return; // the press puts the cursor somewhere
    list.toggle(e);
    if (!list.open && text === null) input.select(); // typing takes the place of what is chosen
  };
  const remove = (e: MouseEvent, gone: string) => {
    refuseSecondPress(e.nativeEvent); // the next chip takes its place
    control.current?.focus();
    change(without(gone));
  };
  const chips = values.filter((v) => textOf(v) || options.some((o) => valueOf(o) === v));

  return (
    <div ref={root} className={className ? `dodd-combobox ${className}` : 'dodd-combobox'} {...ownPresses} onBlur={list.onBlur}>
      <div
        className="dodd-input"
        data-part="frame"
        onMouseDown={(e) => { if (e.target !== control.current) e.preventDefault(); }}
        onClick={press}
      >
        {multiple ? chips.map((v) => {
          const called = namesOf([v])[0];
          return (
            <span key={v} data-part="chip">
              <span data-part="chosen" dir="auto">{textOr(options.find((o) => valueOf(o) === v)?.recordKey, called)}</span>
              {/* No tab stop: Backspace takes the last one away, and the list any of them. */}
              <button type="button" tabIndex={-1} disabled={disabled} data-part="remove" aria-label={`Remove ${called}`} onClick={(e) => remove(e, v)}><Icon name="x" /></button>
            </span>
          );
        }) : null}
        <input
          {...rest}
          {...names}
          {...typing}
          ref={controlRef}
          disabled={disabled}
          // Among several the text is empty also when something is chosen.
          required={rest.required && !(multiple && values.length)}
          aria-required={names['aria-required'] ?? (rest.required || undefined)}
          // On a phone its sheet has the field that is typed into, so no keyboard comes for this one.
          inputMode={list.phone ? 'none' : rest.inputMode}
          className="dodd-focus"
          data-part="control"
          aria-describedby={ids(names['aria-describedby'], multiple && spoken)}
          onClick={onClick}
        />
        <Icon name="chevron-down" />
      </div>
      {multiple ? <span id={spoken} data-part="spoken" role="status">{chips.length ? `Chosen: ${inLine(namesOf(chips))}` : ''}</span> : null}
      {posts}
      {list.view(<input {...typing} ref={inSheet} className="dodd-input dodd-focus" data-part="search" {...list.called} />)}
    </div>
  );
}
