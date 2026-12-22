import { useEffect, useId, useLayoutEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent, type ReactElement, type ReactNode, type RefObject } from 'react';
import { Button } from '../button/Button.tsx';
import { useFieldLabel, type ControlNames } from '../field/Field.tsx';
import { Icon } from '../icons/Icon.tsx';
import type { IconName } from '../icons/svg.ts';
import { refuseSecondPress } from '../second-press.ts';
import { textOf } from '../text.ts';
import { showListAt } from '../tooltip/place.ts';
import { useLostFocus } from '../use-lost-focus.ts';
import { useOpen, type OpenProps } from '../use-open.ts';
import { usePhone, usePopover } from '../use-popover.ts';
import { begins, labelOf, LOADING, valueOf, type ListOption } from './options.ts';
import { Popup } from './Popup.tsx';

/** After this long without a key, typing starts a new word. */
const TYPING_MS = 600;
const PAGE = 10;
/** A screen reader first says what the last key or the opening did. Words that are there from the start it may not say at all. */
const SAID_MS = 400;

export interface ListProps extends OpenProps {
  options: readonly ListOption[];
  /** The options are on their way. */
  loading?: boolean;
  /** Said when there is no option. */
  empty?: string;
}

/** An option that a component adds to its list, such as a folder to go into. */
export interface RowOption extends ListOption {
  icon?: IconName;
  /** It leads to other options, so the list stays open. */
  opens?: boolean;
  /** Its label is a name of a file or the like. */
  code?: boolean;
  /** A word for a screen reader, where only an icon says what it is: "folder". */
  kind?: string;
}

/** How a list closed: by a choice, by Escape, or because somebody went on to something else. */
type Closed = 'pick' | 'escape' | 'leave';

interface OptionList extends ListProps {
  options: readonly RowOption[];
  /** Said under the options. */
  note?: string;
  /** How many options a text found, where the list has others too. */
  matches?: number;
  /** The word of the button of its sheet, where that takes what is typed. */
  done?: string;
  values: readonly string[];
  several: boolean;
  disabled?: boolean;
  /** The names of the control: the list and the title of its sheet take them too. */
  names: ControlNames;
  root: RefObject<HTMLElement | null>;
  /** What keeps the focus while the list is open. In a sheet the list itself has it, or `search`, and this gets it back. */
  control: RefObject<HTMLButtonElement | HTMLInputElement | null>;
  onPick: (value: string) => void;
  onClosed?: (how: Closed) => void;
  /** In a sheet: a button that takes the choice away. */
  onClear?: () => void;
  /** Only for a control that is typed into: letters, Space, Home and End are its own, and in a sheet this text field has the focus. */
  search?: RefObject<HTMLInputElement | null>;
  /** A text narrows the list: it starts at its first option, not at the chosen one. */
  narrowed?: boolean;
}

/** What a screen reader hears of the list, a moment after it changed. */
function Said({ words }: { words: string }): ReactElement {
  const [said, setSaid] = useState('');
  useEffect(() => {
    const later = setTimeout(() => setSaid(words), SAID_MS);
    return () => clearTimeout(later);
  }, [words]);
  return <span data-part="said" role="status">{said}</span>;
}

/** The list of a Select, Multi-select or Combobox. What has the focus names the active option. */
export function useOptionList(props: OptionList) {
  const { options, loading = false, empty = 'No options', note = '', matches, done, values, several, disabled, names, root, control, onPick, onClosed, onClear, search, narrowed = false } = props;
  const [asked, setOpen] = useOpen(props);
  const open = asked && !disabled;
  const phone = usePhone();
  const id = useId();
  const field = useFieldLabel();
  const popup = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<{ index: number; value: string; by: 'key' | 'pointer' } | null>(null);
  /** Whether keys opened it: then its first active option has the ring of the focus. */
  const [byKey, setByKey] = useState(false);
  const typed = useRef({ text: '', at: -Infinity });

  const free = (i: number) => i >= 0 && i < options.length && !options[i].disabled;
  const find = (from: number, step: 1 | -1) => {
    let i = from;
    while (i >= 0 && i < options.length && !free(i)) i += step;
    return free(i) ? i : -1;
  };
  const chosen = options.findIndex((o, i) => free(i) && values.includes(valueOf(o)));
  const start = narrowed || chosen < 0 ? find(0, 1) : chosen;
  // The active option stays the same one while the host adds and removes others around it.
  const isActive = (i: number) => free(i) && valueOf(options[i]) === active?.value;
  const same = active && !isActive(active.index) ? options.findIndex((_, i) => isActive(i)) : (active?.index ?? -1);
  const at = same < 0 ? start : same;

  const activate = (index: number, by: 'key' | 'pointer' = 'key') => {
    if (index >= 0) setActive({ index, value: valueOf(options[index]), by });
  };
  const focusControl = () => control.current?.focus({ preventScroll: true });
  const openList = (key = true) => {
    setActive(null);
    setByKey(key);
    focusControl(); // Safari gives a pressed button no focus, and the keys go to what has it
    if (!open) setOpen(true);
  };
  const close = (how: Closed) => {
    if (popup.current instanceof HTMLDialogElement) popup.current.close(); // the page takes no focus before
    focusControl();
    setOpen(false);
    onClosed?.(how);
  };
  /** A press or the focus went elsewhere: it stays there. */
  const leave = () => {
    if (popup.current?.contains(document.activeElement)) focusControl();
    setOpen(false);
    onClosed?.('leave');
  };
  /** Other options now: start at the first one again. */
  const restart = (key = true) => {
    setActive(null);
    setByKey(key);
  };
  const pick = (index: number, press?: globalThis.MouseEvent) => {
    if (!free(index)) return;
    activate(index, press ? 'pointer' : 'key');
    if (!several && press) refuseSecondPress(press); // the second click of a double click would hit what was under the list, or comes instead
    if (options[index].opens) restart(!press);
    else if (!several) close('pick'); // first, so that focus the host moves stays where it puts it
    onPick(valueOf(options[index]));
  };

  const clear = (e: MouseEvent) => {
    refuseSecondPress(e.nativeEvent);
    close('pick');
    onClear?.();
  };

  usePopover(open && !phone, {
    show: () => {
      if (popup.current && control.current) return showListAt(popup.current, control.current.closest('.dodd-input') ?? control.current);
    },
    owns: (node) => [root.current, ...Array.from(control.current?.labels ?? [])].some((el) => el?.contains(node)),
    onPressOutside: leave,
    onCloseRequest: () => close('escape'),
  });
  useLayoutEffect(() => {
    if (open && phone && !narrowed) search?.current?.select(); // typing takes the place of what is chosen
  }, [open, phone]);
  // The host closed the list while something in it had the focus.
  const lostFocus = useLostFocus(() => control.current);

  useLayoutEffect(() => {
    const [box, item] = [list.current, list.current?.children[at]];
    if (!open || !box || !item || active?.by === 'pointer') return;
    const [b, i] = [box.getBoundingClientRect(), item.getBoundingClientRect()];
    if (i.top < b.top) box.scrollTop -= b.top - i.top;
    else if (i.bottom > b.bottom) box.scrollTop += i.bottom - b.bottom;
  }, [open, phone, at, active]);

  /** To the next option that begins with what is typed. One letter again and again goes through those that begin with it. */
  const typeAhead = (key: string, time: number) => {
    const text = (time - typed.current.at < TYPING_MS ? typed.current.text : '') + key.toLowerCase();
    typed.current = { text, at: time };
    const repeats = Array.from(text).every((c) => c === text[0]);
    const from = Math.max(open ? at : start, 0) + (repeats ? 1 : 0);
    const order = options.map((_, i) => (i + from) % options.length);
    activate(order.find((i) => free(i) && begins(options[i], repeats ? text[0] : text)) ?? -1);
  };
  const isLetter = (e: KeyboardEvent) => !search && e.key.length === 1 && !e.altKey;

  /** What each key does while the list is open. Returns whether it did something. */
  const openKey = (e: KeyboardEvent): boolean => {
    const last = options.length - 1;
    if (e.key === 'ArrowDown') activate(find(at + 1, 1));
    else if (e.key === 'ArrowUp') activate(find(at - 1, -1));
    else if (e.key === 'PageDown') activate(find(Math.min(at + PAGE, last), -1));
    else if (e.key === 'PageUp') activate(find(Math.max(at - PAGE, 0), 1));
    else if (e.key === 'Home' && !search) activate(find(0, 1));
    else if (e.key === 'End' && !search) activate(find(last, -1));
    else if (e.key === 'Escape') close('escape');
    else if (e.key === 'Enter') pick(at);
    // A space inside a word that is being typed belongs to the word: "On track".
    else if (e.key === ' ' && !search && e.timeStamp - typed.current.at >= TYPING_MS) pick(at);
    else if (isLetter(e)) typeAhead(e.key, e.timeStamp);
    else {
      if (e.key === 'Tab' && !phone) close('leave'); // focus is on the control now, so Tab goes on from there
      return false;
    }
    return true;
  };
  const closedKey = (e: KeyboardEvent): boolean => {
    const letter = isLetter(e) && e.key !== ' ';
    const opens = e.key === 'ArrowDown' || e.key === 'ArrowUp' || letter || (!search && (e.key === 'Enter' || e.key === ' '));
    if (!opens) return false;
    openList();
    if (letter) typeAhead(e.key, e.timeStamp);
    return true;
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.nativeEvent.isComposing || e.ctrlKey || e.metaKey || !(open ? openKey(e) : closedKey(e))) return;
    // Handled here: a panel, a dialog or a shortcut of the page must not act on the same key.
    e.preventDefault();
    e.stopPropagation();
  };

  const optionId = (i: number) => `${id}-${i}`;
  const option = (o: RowOption, i: number) => {
    const [key, hint] = [textOf(o.recordKey), textOf(o.hint)];
    return (
      <div
        key={i}
        id={optionId(i)}
        role="option"
        aria-selected={values.includes(valueOf(o))}
        aria-disabled={o.disabled || undefined}
        data-part="option"
        data-active={i === at ? (active?.by ?? (byKey ? 'key' : 'pointer')) : undefined}
        // A list that opens or scrolls under a pointer at rest does not count as pointing.
        onPointerMove={(e) => { if ((e.movementX || e.movementY) && i !== at && free(i)) activate(i, 'pointer'); }}
        onClick={(e) => pick(i, e.nativeEvent)}
      >
        {several ? <span data-part="tick"><Icon name="check" /></span> : null}
        {o.icon ? <span data-part="lead"><Icon name={o.icon} /></span> : null}
        {key ? <span data-part="key" dir="auto">{key}</span> : null}
        <span data-part="text" data-code={o.code} dir="auto">{labelOf(o)}</span>
        {hint ? <span data-part="hint" dir="auto">{hint}</span> : null}
        {o.kind ? <span data-part="said"> {o.kind}</span> : null}
        {o.opens ? <span data-part="lead"><Icon name="chevron-right" /></span> : several ? null : <Icon name="check" />}
      </div>
    );
  };
  const label = names['aria-label'];
  const labelledBy = label ? undefined : (names['aria-labelledby'] ?? field?.id);
  const called = { 'aria-label': label ?? (labelledBy ? undefined : 'Options'), 'aria-labelledby': labelledBy };
  const found = matches ?? options.length;
  const none = loading ? LOADING : note || (options.length ? '' : empty);
  const aria = {
    role: 'combobox',
    'aria-haspopup': 'listbox',
    'aria-expanded': open,
    'aria-controls': open ? id : undefined,
    'aria-activedescendant': open && at >= 0 ? optionId(at) : undefined,
  } as const;

  return {
    open,
    phone,
    /** The name of what it opens. */
    called,
    openList,
    onKeyDown,
    /** A press on the control. The second click of a double click does not close it again, or hit what opened under it. */
    toggle: (e: MouseEvent) => {
      refuseSecondPress(e.nativeEvent);
      if (open) close('leave');
      else openList(e.detail === 0);
    },
    restart,
    onBlur: (e: FocusEvent) => {
      if (open && e.relatedTarget && !root.current?.contains(e.relatedTarget)) leave();
    },
    aria,
    /** The open list; `textField` is the text field of a sheet. */
    view: (textField?: ReactNode): ReactElement | null => (!open ? null : (
      <Popup
        phone={phone}
        popup={popup}
        data-several={several || undefined}
        title={label ?? field?.label ?? 'Options'}
        done={done ?? (several ? 'Done' : undefined)}
        actions={onClear ? <Button variant="quiet" onClick={clear}>Clear</Button> : undefined}
        start={search ?? list}
        onClose={(press) => close(press ? 'leave' : 'escape')}
        {...lostFocus}
      >
        {phone ? textField : null}
        <div
          ref={list}
          id={id}
          role="listbox"
          {...called}
          aria-multiselectable={several || undefined}
          data-part="list"
          {...(phone && !search ? { tabIndex: 0, 'aria-activedescendant': aria['aria-activedescendant'], onKeyDown } : undefined)}
        >
          {options.map(option)}
        </div>
        <span data-part="note" aria-hidden="true">{none}</span>
        <Said words={none || (narrowed ? `${found} ${found === 1 ? 'match' : 'matches'}` : '')} />
      </Popup>
    )),
  };
}
