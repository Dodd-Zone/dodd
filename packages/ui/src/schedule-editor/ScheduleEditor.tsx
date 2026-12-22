'use client';
import { useId, useLayoutEffect, useRef, useState, type ComponentPropsWithRef, type KeyboardEvent, type ReactElement } from 'react';
import { Button } from '../button/Button.tsx';
import { Combobox } from '../combobox/Combobox.tsx';
import { DAY_NAMES } from '../date-picker/calendar.ts';
import type { ListOption } from '../select/options.ts';
import { Select } from '../select/Select.tsx';
import { textOf, textOr } from '../text.ts';
import { TextField } from '../text-field/TextField.tsx';
import { TimePicker } from '../time-picker/TimePicker.tsx';
import { useOpen, type OpenProps } from '../use-open.ts';
import { cronOf, draftOf, problemOf, wordsOf, zoneWords, type Draft, type Mode } from './schedule.ts';

export interface ScheduleEditorProps extends OpenProps, Omit<ComponentPropsWithRef<'div'>, 'children'> {
  /** What runs by it, for the names of its buttons: "night-reconcile". */
  label: string;
  /** The schedule that is saved, as a cron expression of five parts. */
  cron: string;
  /** The zone whose clock it goes by: "Asia/Yerevan". */
  timezone: string;
  /** The owner's own zone, which is called "local time". */
  localTimezone?: string;
  /** The current moment, from the host: how far a zone is from UTC changes with the season. */
  now: Date | string | number;
  /** The zones to choose from. Without them the zone is only shown. */
  timezones?: readonly ListOption[];
  /** Another zone was chosen. It is saved with the rest. */
  onTimezoneChange?: (timezone: string) => void;
  /** Beside the schedule: "next run in 3h". */
  next?: string;
  /** The words for an expression that the choices here can't make; nothing when there are none. */
  describe?: (cron: string) => string | null | undefined;
  /** What is wrong with an expression that somebody wrote. */
  validate?: (cron: string) => string | null | undefined;
  /** Saves it. It closes once a promise is fulfilled; one that is rejected leaves it open with the message of its error. */
  onSave: (cron: string, timezone: string) => unknown;
  /** Back to the schedule that it came with, as `onSave`. Leave it out while that one is in use. */
  onReset?: () => unknown;
}

const MODES: { value: Mode; label: string }[] = [
  { value: 'hourly', label: 'Hourly' }, { value: 'daily', label: 'Daily' }, { value: 'weekdays', label: 'Weekdays' }, { value: 'weekly', label: 'Weekly' },
  { value: 'custom', label: 'Cron expression' },
];

/**
 * Schedule editor: when something runs, in words, and the choices that change it. Style it with `schedule-editor.css`, `time-picker.css` and
 * what that needs.
 */
export function ScheduleEditor(props: ScheduleEditorProps): ReactElement {
  const {
    label, cron, timezone, localTimezone, now, timezones, onTimezoneChange, next, describe, validate, onSave, onReset,
    open: _open, defaultOpen: _defaultOpen, onOpenChange: _onOpenChange, className, ...rest
  } = props;
  const [open, setOpen] = useOpen(props);
  const [saved, zone] = [textOf(cron), textOf(timezone)];
  const id = useId();
  const what = textOr(label, 'this job');
  const box = useRef<HTMLDivElement>(null);
  const edit = useRef<HTMLButtonElement>(null);
  /** What is changed here, on top of what is saved. */
  const [changed, setChanged] = useState<{ draft?: Draft; zone?: string }>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<'save' | 'reset' | null>(null);

  const first = draftOf(saved);
  const draft = changed.draft ?? first;
  const inZone = changed.zone ?? zone;
  const change = (part: Partial<Draft>) => {
    setChanged({ ...changed, draft: { ...draft, ...part } });
    setError('');
  };

  // The button that had the focus goes: to the first choice, and back to Edit.
  const moves = useRef(false);
  useLayoutEffect(() => {
    if (moves.current) (open ? box.current?.querySelector<HTMLElement>('[role=combobox]') : edit.current)?.focus({ preventScroll: true });
    moves.current = false;
  }, [open]);
  const turn = (to: boolean) => {
    const at = document.activeElement;
    moves.current = to || at === document.body || Boolean(box.current?.contains(at));
    setChanged({});
    setError('');
    setOpen(to);
  };

  const send = async (kind: 'save' | 'reset', action: () => unknown) => {
    if (busy) return;
    setBusy(kind);
    setError('');
    try {
      await action();
      turn(false);
    } catch (e) {
      setError(textOf(e instanceof Error ? e.message : e) || 'It could not be saved. Try again.');
    } finally {
      setBusy(null);
    }
  };
  const save = () => {
    // A time that can't be read says so itself, and the one from before is not what is meant.
    const unread = box.current?.querySelector<HTMLInputElement>('input:invalid');
    if (unread) return unread.focus();
    const problem = problemOf(draft) ?? (draft.mode === 'custom' ? textOf(validate?.(cronOf(draft))) : '');
    if (problem) return setError(problem);
    // The same schedule keeps its own spelling.
    const written = !problemOf(first) && cronOf(draft) === cronOf(first) ? saved : cronOf(draft);
    if (written === saved && inZone === zone) return turn(false);
    void send('save', () => onSave(written, inZone));
  };

  const base = className ? `dodd-schedule ${className}` : 'dodd-schedule';
  const own = (of: Draft) => (of.custom.trim() ? textOf(describe?.(of.custom.trim())) : '');
  if (!open) {
    const words = wordsOf(first)?.line ?? own(first);
    return (
      <div {...rest} className={base} data-form="view">
        <span data-part="line">
          {words || (saved ? <code data-part="code">{saved}</code> : 'No schedule')}
          {textOf(next) ? ` · ${textOf(next)}` : ''}
        </span>
        <Button ref={edit} variant="quiet" aria-label={`Edit the schedule of ${what}`} onClick={() => turn(true)}>Edit</Button>
      </div>
    );
  }

  const clock = zoneWords(inZone, localTimezone, now);
  const sentence = problemOf(draft) ? undefined : wordsOf(draft)?.sentence;
  const wrong = { 'aria-invalid': error ? true : undefined, 'aria-describedby': error ? `${id}-error` : undefined } as const;
  return (
    <div
      {...rest}
      className={base}
      data-form="edit"
      role="group"
      aria-label={`Schedule of ${what}`}
      onKeyDown={(e: KeyboardEvent<HTMLDivElement>) => {
        rest.onKeyDown?.(e);
        if (e.defaultPrevented) return;
        if (e.key === 'Escape') { if (!busy) turn(false); } else if (e.key !== 'Enter' || !(e.target instanceof HTMLInputElement)) return;
        e.preventDefault(); // Enter must not send a form around it
        e.stopPropagation();
      }}
    >
      <div ref={box} data-part="box">
        <div data-part="choices">
          <span data-part="mode">
            <Select
              aria-label="How often"
              options={MODES}
              value={draft.mode}
              // An expression starts with the one that the choices made.
              onValueChange={(mode) => change({ mode: mode as Mode, ...(draft.mode !== 'custom' && !problemOf(draft) ? { custom: cronOf(draft) } : {}) })}
            />
          </span>
          {draft.mode === 'custom' ? (
            <span data-part="expression">
              <TextField mono dir="ltr" aria-label="Cron expression" {...wrong} placeholder="0 9 * * 1" autoComplete="off" spellCheck={false} value={draft.custom} onChange={(e) => change({ custom: e.target.value })} />
            </span>
          ) : null}
          {draft.mode === 'hourly' ? (
            <span data-part="time">
              <TextField mono inputMode="numeric" aria-label="Minute" {...wrong} placeholder="0" autoComplete="off" value={draft.minute} onChange={(e) => change({ minute: e.target.value })} />
            </span>
          ) : null}
          {draft.mode === 'daily' || draft.mode === 'weekdays' || draft.mode === 'weekly' ? (
            <span data-part="time"><TimePicker aria-label="Time" step={5} value={draft.time} onValueChange={(time) => change({ time })} /></span>
          ) : null}
          {draft.mode === 'weekly' ? (
            <div role="group" aria-label="Days" aria-describedby={wrong['aria-describedby']} data-part="days">
              {DAY_NAMES.map((name, day) => {
                const on = draft.days.includes(day);
                return (
                  <button
                    key={name}
                    type="button"
                    className="dodd-focus"
                    data-part="day"
                    aria-label={name}
                    aria-pressed={on}
                    onClick={() => change({ days: on ? draft.days.filter((d) => d !== day) : [...draft.days, day].sort((a, b) => a - b) })}
                  >
                    {name[0]}
                  </button>
                );
              })}
            </div>
          ) : null}
          {timezones ? (
            <span data-part="zone">
              <Combobox
                aria-label="Time zone"
                options={timezones}
                value={inZone || null}
                onValueChange={(to) => {
                  if (!to) return; // a schedule always has a zone
                  setChanged({ ...changed, zone: to });
                  setError('');
                  onTimezoneChange?.(to);
                }}
              />
            </span>
          ) : null}
        </div>
        <span data-part="words" role="status">
          {sentence ? `Runs ${sentence} ${clock}` : draft.mode !== 'custom' ? '' : own(draft) ? `${own(draft)}, ${clock}` : `There are no words for this expression. Its clock: ${clock}.`}
        </span>
        {error ? <span id={`${id}-error`} data-part="error" role="alert">{error}</span> : null}
        <div data-part="actions">
          <Button variant="primary" busy={busy === 'save'} busyLabel="Saving…" onClick={save}>Save</Button>
          {onReset ? <Button variant="quiet" busy={busy === 'reset'} onClick={() => void send('reset', onReset)}>Back to default</Button> : null}
          <Button variant="quiet" onClick={() => { if (!busy) turn(false); }}>Cancel</Button>
        </div>
      </div>
    </div>
  );
}
