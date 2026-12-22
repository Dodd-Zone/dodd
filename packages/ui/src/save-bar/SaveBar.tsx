'use client';
import { useRef, type MouseEvent, type ReactElement } from 'react';
import { Button } from '../button/Button.tsx';
import { Icon } from '../icons/Icon.tsx';
import { toReact } from '../react.ts';
import { glyphTree } from '../status/glyphs.ts';
import { textOr } from '../text.ts';
import { timeWords, type TimeInput } from '../time/words.ts';
import { useLostFocus } from '../use-lost-focus.ts';
import { usePressGuard } from '../use-press-guard.ts';

export const SAVE_STATES = ['clean', 'dirty', 'saving', 'saved', 'conflict', 'error'] as const;
export type SaveState = (typeof SAVE_STATES)[number];
const LAYOUTS = ['box', 'page'] as const;

export interface SaveBarProps {
  /** `clean` draws nothing; keep the bar mounted, so that the other states are announced. */
  state: SaveState;
  /** What will change, in one plain line: "2 unsaved changes: description, default tab". It stays until the changes are saved. */
  change?: string | null;
  /** Saving also does something else ("its 14 tasks move to Waiting"): amber. */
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
  /** Puts the fields back. The bar itself never touches them. */
  onDiscard?: () => void;
  /** Shows what was changed elsewhere, beside what was typed here. */
  onReview?: () => void;
  /** `page` is a strip across the page with its content in the middle; `box` stands in a panel. */
  layout?: (typeof LAYOUTS)[number];
  className?: string;
}

const WORDS: Partial<Record<SaveState, string>> = { saving: 'Saving…', saved: 'Saved', conflict: 'Changed elsewhere', error: 'Could not save changes' };

/**
 * Save bar: the one place of a form that saves it, at the lower edge of what it stands in. It holds no values, so nothing typed is
 * lost when saving fails. Style it with `save-bar.css`, `button.css`, `tooltip.css` and `focus.css`.
 */
export function SaveBar(props: SaveBarProps): ReactElement {
  const { state, change, warns = false, message, savedAt, saveLabel, onSave, form, onDiscard, onReview, layout = 'box', className } = props;
  if (!SAVE_STATES.includes(state)) throw new Error(`SaveBar: unknown state ${String(state)}`);
  if (!LAYOUTS.includes(layout)) throw new Error(`SaveBar: unknown layout ${String(layout)}`);
  const bar = useRef<HTMLDivElement>(null);
  const keepFocus = useLostFocus(() => bar.current);
  const tooSoon = usePressGuard(state);
  const press = (then?: () => void) => (e: MouseEvent) => {
    if (tooSoon(e)) return e.preventDefault(); // nor submit the form
    then?.();
  };

  const failed = state === 'conflict' || state === 'error';
  const own = WORDS[state];
  const words = own && textOr(message, own);
  const line = state === 'clean' || state === 'saved' ? '' : textOr(change, state === 'dirty' ? 'Unsaved changes' : '');
  const time = state === 'saved' && savedAt ? timeWords({ ...savedAt, format: 'ago' }) : undefined;
  const saves = state === 'dirty' || state === 'saving' || state === 'error';
  return (
    <div
      ref={bar} role="group" aria-label="Save changes" tabIndex={-1} data-state={state} data-layout={layout}
      className={className ? `dodd-save-bar dodd-focus ${className}` : 'dodd-save-bar dodd-focus'} {...keepFocus}
    >
      <div data-part="text">
        {/* Always there, so that it is announced when it fills. The line of changes stands outside it: it changes with every field. */}
        <span data-part="status" role="status">
          {state === 'saved' || failed ? <span data-part="glyph" aria-hidden="true">{state === 'conflict' ? <Icon name="alert-triangle" /> : toReact(glyphTree(state === 'saved' ? 'done' : 'failed'))}</span> : null}
          {words ? <span dir="auto">{words}</span> : null}
        </span>
        {line ? <span data-part="change" data-tone={warns ? 'attention' : undefined} dir="auto">{line}</span> : null}
      </div>
      {time ? <time data-part="time" dateTime={time.dateTime}>{time.text[0].toUpperCase() + time.text.slice(1)}</time> : null}
      {saves || (state === 'conflict' && onReview) ? (
        <div data-part="actions">
          {onDiscard && (state === 'dirty' || state === 'error') ? <Button key="discard" variant="quiet" onClick={press(onDiscard)}>Discard</Button> : null}
          {/* One button through every state, so that it keeps focus. */}
          <Button
            key="main" variant={failed ? 'secondary' : 'primary'} busy={state === 'saving'}
            {...(saves ? { type: onSave ? 'button' : 'submit', form, onClick: press(onSave) } : { onClick: press(onReview) })}
          >
            {state === 'conflict' ? 'Review' : state === 'error' ? 'Retry' : textOr(saveLabel, 'Save')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
