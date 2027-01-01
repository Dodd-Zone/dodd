'use client';
import { useId, useRef, useState, type ChangeEvent, type ComponentPropsWithRef, type KeyboardEvent, type MouseEvent, type ReactElement } from 'react';
import { ids, useField } from '../field/Field.tsx';
import { ownPresses, useMergedRef } from '../host-events.ts';
import { Icon } from '../icons/Icon.tsx';
import { matching } from '../select/options.ts';
import { useChosen } from '../select/use-chosen.tsx';
import { useOptionList, type RowOption } from '../select/use-option-list.tsx';
import { textOf } from '../text.ts';
import type { OpenProps } from '../use-open.ts';
import { cleanPath, inside, instead, isPath, nameOfPath, samePath, splitPath } from './paths.ts';

/** What is in one folder. */
export interface PathListing {
  /** The folder. */
  path: string;
  /** The folder around it; none for the first one. */
  parent?: string | null;
  entries: readonly { name: string; path: string; kind: 'dir' | 'file' }[];
  /** Where else to start: "Home", "Projects". */
  places?: readonly { label: string; path: string }[];
  /** There is more in the folder than `entries` has. */
  truncated?: boolean;
}

export interface PathPickerProps extends OpenProps, Omit<ComponentPropsWithRef<'input'>, 'type' | 'role' | 'size' | 'value' | 'defaultValue' | 'onChange' | 'readOnly'> {
  /** Controlled. '' or `null` is none. */
  value?: string | null;
  defaultValue?: string;
  onValueChange?: (path: string) => void;
  /** The folder that was asked for last. */
  listing?: PathListing | null;
  /** Asks for the content of a folder; without one, of the first place. */
  onBrowse?: (folder: string | undefined) => void;
  /** Why the folder that was asked for can't be shown. */
  browseError?: string;
  /** Only folders can be chosen. */
  foldersOnly?: boolean;
  /** The host looked, and the chosen path is not there any more. */
  missing?: boolean;
}

/**
 * Path picker: a file or a folder by its path, typed, pasted, or found by going through the folders that the host lists. `className` goes to
 * the wrapper, every other prop to the `<input>`. Style it with `path-picker.css` and the CSS of Combobox.
 */
export function PathPicker(props: PathPickerProps): ReactElement {
  const {
    value, defaultValue, onValueChange, listing = null, onBrowse, browseError, foldersOnly = false, missing = false,
    name, disabled, open, defaultOpen, onOpenChange, className, ref, onKeyDown, onClick, ...rest
  } = props;
  const root = useRef<HTMLDivElement>(null);
  const control = useRef<HTMLInputElement>(null);
  const inSheet = useRef<HTMLInputElement>(null);
  const controlRef = useMergedRef(control, ref);
  const missingId = useId();
  const names = useField('PathPicker', rest);
  const { values, choose, posts } = useChosen({ value: value === undefined ? undefined : textOf(value), defaultValue: textOf(defaultValue), name, disabled, form: rest.form }, control);
  const current = values[0] ?? '';
  /** What stands in the field instead of the value. `typed` is false for a folder that was only opened. `start` is the folder that stood there before the typing. */
  const [text, setText] = useState<{ path: string; typed: boolean; start: string } | null>(null);
  /** The other places are shown, not a folder. */
  const [elsewhere, setElsewhere] = useState(false);
  /** The folder that was asked for, and the listing that was here before the answer. */
  const [asked, setAsked] = useState<{ folder: string; before: PathListing | null } | null>(null);

  const browse = (folder: string) => {
    setAsked({ folder, before: listing });
    setElsewhere(false);
    onBrowse?.(folder || undefined);
  };
  const go = (folder: string) => {
    setText({ path: inside(folder), typed: false, start: inside(folder) });
    browse(folder);
  };
  const take = (path: string) => {
    if (path === current) return;
    choose([path]);
    onValueChange?.(path);
  };

  const error = textOf(browseError);
  const waiting = !error && (listing ? asked !== null && asked.before === listing && asked.folder !== '' && !samePath(listing.path, asked.folder) : true);
  const here = waiting || error ? null : listing;
  const filter = text ? splitPath(text.path)[1] : '';
  const places = listing?.places ?? [];
  const entries = (here?.entries ?? []).filter((e) => !foldersOnly || e.kind === 'dir');
  const exact = filter ? entries.find((e) => textOf(e.name).toLowerCase() === filter.toLowerCase()) : undefined;
  const typed = text?.typed ? cleanPath(text.path) : '';

  const placeRows = (): RowOption[] => places.map((p) => ({ value: `go:${p.path}`, label: p.label, hint: p.path, icon: 'folder', opens: true }));
  const entryRows: RowOption[] = entries.map((e) => ({
    value: `${e.kind === 'dir' ? 'go' : 'take'}:${e.path}`, label: textOf(e.name) || nameOfPath(e.path), icon: e.kind === 'dir' ? 'folder' : 'file', opens: e.kind === 'dir', code: true, kind: e.kind === 'dir' ? 'folder' : 'file',
  }));
  const rows = (): RowOption[] => {
    // What is typed itself comes after what it finds. An entry that it names is the same.
    const own: RowOption[] = typed && !exact ? [{ value: `take:${typed}`, label: `Use “${typed}”` }] : [];
    // A path that ends at a folder means the folder: Enter takes it, and the folder below it can still be opened.
    const whole: RowOption[] = exact?.kind === 'dir' && isPath(typed) ? [{ value: `take:${exact.path}`, label: `Use “${typed}”`, icon: 'check' }] : [];
    if (elsewhere) return placeRows();
    if (error) return [...own, ...placeRows()];
    if (filter || !here) return [...whole, ...matching(entryRows, filter), ...own];
    const parent = textOf(here.parent);
    return [
      { value: `take:${here.path}`, label: 'Use this folder', icon: 'check' },
      ...(parent ? [{ value: `go:${parent}`, label: `Up to ${nameOfPath(parent)}`, icon: 'chevron-left', opens: true } as const] : []),
      ...(places.length ? [{ value: 'places', label: 'Other places', icon: 'folder', opens: true } as const] : []),
      ...entryRows,
    ];
  };
  const options = rows();
  const nothing = foldersOnly ? 'No folders in it' : 'This folder is empty';

  const list = useOptionList({
    options,
    loading: waiting,
    empty: filter ? 'No matches' : 'Nothing to show',
    note: error || (!filter && here && !entries.length && !elsewhere ? nothing : here?.truncated ? 'Not everything is shown. Type the path of what is missing.' : ''),
    open, defaultOpen, disabled, names, root, control, search: inSheet, several: false,
    values: current ? options.flatMap((o) => (samePath(o.value.replace(/^(go|take):/, ''), current) ? o.value : [])) : [],
    narrowed: Boolean(filter),
    matches: filter ? matching(entryRows, filter).length : undefined,
    done: 'Done',
    onClear: !current || rest.required || names['aria-required'] ? undefined : () => take(''),
    onOpenChange: (next) => {
      // Beside what is chosen. A text that is being typed asks for itself.
      if (next) browse(splitPath(current)[0]);
      onOpenChange?.(next);
    },
    onPick: (row) => {
      if (row === 'places') return setElsewhere(true);
      const path = row.slice(row.indexOf(':') + 1);
      if (row.startsWith('go:')) return go(path);
      setText(null);
      take(path);
    },
    onClosed: (how) => {
      setText(null);
      setElsewhere(false);
      if (how !== 'leave' || !text?.typed) return;
      // Going on keeps a path, and the entry that a name stands for. Any other text only looked for something.
      if (exact) take(exact.path);
      else if (typed ? isPath(typed) : !list.phone) take(typed); // emptied in a sheet it only looks for something else
    },
  });
  // The host closed the list, or refused to open it: what was typed goes with it.
  if (!list.open && text !== null) setText(null);

  // With nothing chosen it says where one is.
  const opened = !current && list.open && here ? inside(here.path) : '';
  const typing = {
    ...list.aria,
    'aria-autocomplete': 'list',
    type: 'text',
    dir: 'ltr',
    autoComplete: 'off',
    autoCapitalize: 'none',
    spellCheck: false,
    placeholder: rest.placeholder ?? (foldersOnly ? 'Choose a folder' : 'Choose a file or folder'),
    value: text?.path ?? (current || opened),
    onChange: (e: ChangeEvent<HTMLInputElement>) => {
      e.stopPropagation(); // looking for something is no change of the form around it; a choice is
      const start = text?.start ?? opened;
      const path = instead(e.target.value, start, text?.path ?? opened);
      if (list.open) list.restart();
      else list.openList();
      setText({ path, typed: true, start });
      const [folder] = splitPath(path);
      const shown = list.open ? (asked?.folder || textOf(listing?.path)) : splitPath(current)[0];
      if (folder && !samePath(folder, shown)) browse(folder);
      else setElsewhere(false);
    },
    onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => {
      onKeyDown?.(e);
      list.onKeyDown(e);
    },
  } as const;

  const press = (e: MouseEvent<HTMLElement>) => {
    const input = control.current;
    if (!input || input.matches(':disabled') || (list.open && e.target === input)) return; // the press puts the cursor somewhere
    list.toggle(e);
    if (!list.open) input.select(); // typing takes the place of what is chosen
  };
  const mono = Boolean(typing.value) || undefined; // not for the words that stand in an empty one
  const gone = missing && Boolean(current) && !text;

  return (
    <div ref={root} className={`dodd-combobox dodd-path-picker${className ? ` ${className}` : ''}`} {...ownPresses} onBlur={list.onBlur}>
      <div
        className="dodd-input"
        data-part="frame"
        data-mono={mono}
        data-missing={gone || undefined}
        onMouseDown={(e) => { if (e.target !== control.current) e.preventDefault(); }}
        onClick={press}
      >
        <input
          title={current || undefined}
          {...rest}
          {...names}
          {...typing}
          ref={controlRef}
          disabled={disabled}
          // On a phone its sheet has the field that is typed into, so no keyboard comes for this one.
          inputMode={list.phone ? 'none' : rest.inputMode}
          className="dodd-focus"
          data-part="control"
          aria-describedby={ids(names['aria-describedby'], gone && missingId)}
          onClick={onClick}
        />
        <Icon name="folder" />
      </div>
      {gone ? <span id={missingId} data-part="missing">This path is not there any more</span> : null}
      {posts}
      {list.view(<input {...typing} ref={inSheet} className="dodd-input dodd-focus" data-part="search" data-mono={mono} {...list.called} />)}
    </div>
  );
}
