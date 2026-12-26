'use client';
import { useEffect, useId, useLayoutEffect, useRef, type FocusEvent, type MouseEvent, type ReactElement } from 'react';
import { Button } from '../button/Button.tsx';
import { Icon } from '../icons/Icon.tsx';
import { toReact } from '../react.ts';
import { refuseSecondPress } from '../second-press.ts';
import { glyphTree } from '../status/glyphs.ts';
import { textOr } from '../text.ts';
import { timeWords, type TimeInput } from '../time/words.ts';
import { useLostFocus } from '../use-lost-focus.ts';
import { usePressGuard } from '../use-press-guard.ts';

export const SAVE_STATES = ['clean', 'dirty', 'saving', 'saved', 'conflict', 'error', 'blocked'] as const;
export type SaveState = (typeof SAVE_STATES)[number];
const LAYOUTS = ['box', 'page'] as const;

export interface SaveBarProps {
  /** `clean` draws nothing; keep the bar mounted, so that the other states are announced. `blocked`: nothing can be saved now, whoever tries; `message` says why, and only Discard is left. */
  state: SaveState;
  /** What will change, in one plain line: "2 unsaved changes: description, default tab". It stays until the changes are saved. */
  change?: string | null;
  /** `change` says that saving also does something else ("its 14 tasks move to Waiting"): amber, announced and never cut. */
  warns?: boolean;
  /** In place of the state's own words: "Could not save: the file is locked". */
  message?: string | null;
  /** When it was saved, shown beside "Saved". */
  savedAt?: Omit<TimeInput, 'format'> | null;
  saveLabel?: string;
  /** Saves, also from "Retry". Without it the button submits its form. */
  onSave?: () => void;
  /** The id of the form to submit, where the bar stands outside it. */
  form?: string;
  /** Puts the fields back; in a conflict ("Discard mine") to what was changed elsewhere. The bar itself never touches them. */
  onDiscard?: () => void;
  /** "Keep mine" in a conflict: what was typed here stays, and the next save goes over what was changed elsewhere. The form shows that text until then. */
  onKeep?: () => void;
  /** Where the focus goes after a save by key, in place of the field last typed in, such as to what opens a form that closes. */
  afterSave?: () => HTMLElement | null | undefined;
  /** `page` is a strip across the page with its content in the middle; `box` stands in a panel. */
  layout?: (typeof LAYOUTS)[number];
  className?: string;
}

const WORDS: Partial<Record<SaveState, string>> = { saving: 'Saving…', saved: 'Saved', conflict: 'Changed elsewhere', error: 'Could not save changes', blocked: "This can't be saved now" };

/** Safari before 17.4 can't say it. */
const seen = (e: HTMLElement): boolean => e.tabIndex >= 0 && (typeof e.checkVisibility !== 'function' || e.checkVisibility());
const CONTROLS = 'a[href], button:enabled, input:enabled, select:enabled, textarea:enabled, [tabindex]';
const onlyRead = (e: HTMLElement): boolean => e.matches('[readonly]');
/** Where to go on in a place that `gone` was taken out of, or can only be read in: the last field, if it was one, else the first control. */
const beside = (gone: HTMLElement, place: HTMLElement): HTMLElement | undefined => {
  const all = [...place.querySelectorAll<HTMLElement>(CONTROLS)].filter((e) => seen(e) && !onlyRead(e));
  return (gone.matches('input, textarea') ? all.filter((e) => e.matches(gone.tagName)).at(-1) : undefined) ?? all[0];
};

/** A field a person fills in: nothing that a press of Enter or Space acts on, such as a button or a switch, and no picker, which can save what is typed as soon as it is left. */
const WRITTEN = 'textarea:enabled, input:enabled:not([role=combobox], [type=checkbox], [type=radio], [type=button], [type=submit], [type=reset], [type=image], [type=file], [type=range], [type=color], [type=hidden])';
const written = (e: HTMLElement): boolean => e.matches(WRITTEN) && !onlyRead(e) && seen(e);

type Filled = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | HTMLButtonElement;
/** What holds a value. Also a field that can only be read: a button beside it can change it, as for a picture. */
const FILLED = "input:enabled, textarea:enabled, select:enabled, button[aria-haspopup='listbox']:enabled";
/** What stands in it. A choice is a button with its words. */
const inIt = (field: Filled): string => (field.matches('button') ? field.textContent ?? '' : field.matches("[type='checkbox'], [type='radio']") ? String((field as HTMLInputElement).checked) : field.value);

/** The fields of what the bar stands in, never those outside its panel. */
const fieldsAround = (bar: HTMLElement): Filled[] => {
  const end = bar.closest('.dodd-panel, dialog, main') ?? document.body;
  for (let at = bar.parentElement; at && end.contains(at); at = at.parentElement) {
    const fields = [...at.querySelectorAll<Filled>(FILLED)].filter(seen);
    if (fields.some((e) => !onlyRead(e))) return fields;
  }
  return [];
};

/**
 * Save bar: the one place of a form that saves it, at the lower edge of what it stands in. It holds no values, so nothing typed is
 * lost when saving fails. Style it with `save-bar.css`, `button.css`, `tooltip.css` and `focus.css`.
 */
export function SaveBar(props: SaveBarProps): ReactElement {
  const { state, change, warns = false, message, savedAt, saveLabel, onSave, form, onDiscard, onKeep, afterSave, layout = 'box', className } = props;
  if (!SAVE_STATES.includes(state)) throw new Error(`SaveBar: unknown state ${String(state)}`);
  if (!LAYOUTS.includes(layout)) throw new Error(`SaveBar: unknown layout ${String(layout)}`);
  const bar = useRef<HTMLDivElement>(null);
  const id = useId();
  /** Where the focus was before it came into the bar, and what that stood in, from the inside out. */
  const before = useRef<HTMLElement[]>([]);
  const discarded = useRef(false);
  /** The way to the field that was last typed in. */
  const edited = useRef<HTMLElement[]>([]);
  /** When Save was pressed, no other field held the text of that one. */
  const alone = useRef(false);
  /** The last press in the bar was a key's. A pointer keeps the focus on the bar: a field would open a phone's keyboard. */
  const byKey = useRef(false);
  /** What stood in the fields when Discard was pressed. */
  const typed = useRef<{ field: Filled; text: string; way: HTMLElement[] }[]>([]);
  const wayTo = (from: HTMLElement) => {
    const way: HTMLElement[] = [];
    for (let at: HTMLElement | null = from; at && !at.contains(bar.current); at = at.parentElement) way.push(at);
    return way;
  };
  /** The way to what was thrown away: where the focus was, if that lost its text or went away, else the first that did. */
  const wayToLost = () => {
    const lost = typed.current.filter(({ field, text }) => !field.isConnected || inIt(field) !== text);
    const last = before.current[0];
    if (last?.isConnected ? lost.some(({ field }) => field === last) : before.current.some((e) => e.isConnected)) return before.current;
    if (lost[0]) return lost[0].way;
    // Every field kept its text: a removed one is back, or they stand in their old order again.
    const back = fieldsAround(bar.current!).find((field, i) => field !== typed.current[i]?.field);
    if (back) return wayTo(back);
    return last && !onlyRead(last) ? before.current : typed.current.find(({ field }) => !onlyRead(field))?.way ?? [];
  };
  /** Back to what was thrown away, or to the place where that was. */
  const wayBack = () => {
    const [from, ...around] = wayToLost();
    const places = around.filter((e) => e.isConnected);
    const back = from?.isConnected && !onlyRead(from) ? from
      // Beside a field that can only be read stands what changes it, such as Browse.
      : from && (from.isConnected ? places : places.slice(0, 1)).map((place) => beside(from, place)).find(Boolean);
    back?.scrollIntoView({ block: 'nearest' });
    return back ?? bar.current;
  };
  /** After a save: what the host names, else the field that was typed in, else the bar. Never something that acts. */
  const wayOn = () => {
    const [field, ...around] = edited.current;
    // A field that was made anew, as in a row that was added or moved: the one with its text. A neighbour is no place to go on typing.
    const near = !field ? [] : field.isConnected ? [field] : !alone.current ? [] : [...around.find((e) => e.isConnected)?.querySelectorAll<HTMLElement>(field.tagName) ?? []].filter((e) => inIt(e as Filled) === inIt(field as Filled));
    const same = near.filter(written);
    const back = afterSave?.() ?? (same.length === 1 ? same[0] : undefined);
    back?.scrollIntoView({ block: 'nearest' });
    return back ?? bar.current;
  };
  // Discard is the bar's last word, and so is a save: nothing is left of the bar's buttons to be focused.
  const keepFocus = useLostFocus(() => (discarded.current && state === 'clean' ? wayBack() : byKey.current && (state === 'saved' || state === 'clean') ? wayOn() : bar.current));
  useLayoutEffect(() => {
    // Something else is still typed: "Discard mine" is now "Discard", and a second press on it would take that, too.
    // Safari gives the focus to the bar when a button in it is pressed, so nothing was lost there and nothing went back.
    if (discarded.current && (state === 'dirty' || state === 'clean') && bar.current?.contains(document.activeElement)) wayBack()?.focus({ preventScroll: true });
    // What is typed from now on has places of its own.
    if (discarded.current) before.current = [];
    if (state === 'clean') { edited.current = []; byKey.current = false; }
    discarded.current = false;
  }, [state]);
  // Heard from the field itself: a draft that was kept over a reload changes nothing in the bar while it is typed on.
  useEffect(() => {
    const typing = ({ target }: Event) => {
      const end = bar.current!.closest('.dodd-panel, dialog, main') ?? document.body;
      if (target instanceof HTMLElement && end.contains(target) && written(target)) edited.current = wayTo(target);
    };
    document.addEventListener('input', typing, true);
    return () => document.removeEventListener('input', typing, true);
  }, []);
  const comes = (e: FocusEvent) => {
    keepFocus.onFocus(e);
    const from = e.relatedTarget;
    if (!(from instanceof HTMLElement) || bar.current?.contains(from)) return;
    before.current = wayTo(from);
  };
  const discard = () => {
    // Now, because the form may close with what was typed.
    typed.current = fieldsAround(bar.current!).map((field) => ({ field, text: inIt(field), way: wayTo(field) }));
    discarded.current = true;
    onDiscard?.();
  };
  const tooSoon = usePressGuard(state);
  /** Enter on Save in the moment in which the conflict comes doesn't keep mine: nobody has seen yet what that is about. */
  const unseen = usePressGuard(state === 'conflict', bar);
  const press = (then?: () => void) => (e: MouseEvent) => {
    if (tooSoon(e)) return e.preventDefault(); // nor submit the form
    refuseSecondPress(e.nativeEvent);
    byKey.current = e.detail === 0;
    const field = edited.current[0] as Filled | undefined;
    const alike = field ? fieldsAround(bar.current!).filter((other) => other.matches(field.tagName) && inIt(other) === inIt(field)) : [];
    alone.current = alike.length === 1 && alike[0] === field;
    then?.();
  };

  const failed = state === 'conflict' || state === 'error' || state === 'blocked';
  const own = WORDS[state];
  const words = own && textOr(message, own);
  const line = state === 'clean' || state === 'saved' ? '' : textOr(change, state === 'dirty' ? 'Unsaved changes' : '');
  const time = state === 'saved' && savedAt ? timeWords({ ...savedAt, format: 'ago' }) : undefined;
  const saves = state === 'dirty' || state === 'saving' || state === 'error';
  const keeps = state === 'conflict' && onKeep;
  const discards = onDiscard && (state === 'dirty' || failed);
  const about = line ? <span id={id} data-part="change" data-tone={warns ? 'attention' : undefined} dir="auto">{line}</span> : null;
  return (
    <div
      ref={bar} role="group" aria-label="Save changes" tabIndex={-1} data-state={state} data-layout={layout}
      className={className ? `dodd-save-bar dodd-focus ${className}` : 'dodd-save-bar dodd-focus'} onFocus={comes} onBlur={keepFocus.onBlur}
    >
      <div data-part="text">
        {/* Always there, so that it is announced when it fills. The line of changes stands outside it: it changes with every field. */}
        <span data-part="status" role="status">
          {state === 'saved' || failed ? <span data-part="glyph" aria-hidden="true">{state === 'conflict' || state === 'blocked' ? <Icon name="alert-triangle" /> : toReact(glyphTree(state === 'saved' ? 'done' : 'failed'))}</span> : null}
          {words ? <span dir="auto">{words}</span> : null}
        </span>
        {warns ? null : about}
        {/* A consequence is announced, though. */}
        <span data-part="consequence" role="status">{warns ? about : null}</span>
      </div>
      {time ? <time data-part="time" dateTime={time.dateTime}>{time.text[0].toUpperCase() + time.text.slice(1)}</time> : null}
      {saves || keeps || discards ? (
        <div data-part="actions">
          {discards ? <Button key="discard" variant="quiet" onClick={press(discard)}>{state === 'conflict' ? 'Discard mine' : 'Discard'}</Button> : null}
          {/* One button through every state, so that it keeps focus. "Keep mine" turns into the button that submits while its press is still on the way: that must not save. */}
          {saves || keeps ? <Button
            key="main" aria-describedby={saves && line ? id : undefined} variant={failed ? 'secondary' : 'primary'} busy={state === 'saving'}
            {...(saves ? { type: onSave ? 'button' : 'submit', form, onClick: press(onSave) } : { onClick: (e: MouseEvent) => { e.preventDefault(); if (!unseen(e)) press(onKeep)(e); } })}
          >
            {state === 'conflict' ? 'Keep mine' : state === 'error' ? 'Retry' : textOr(saveLabel, 'Save')}
          </Button> : null}
        </div>
      ) : null}
    </div>
  );
}
