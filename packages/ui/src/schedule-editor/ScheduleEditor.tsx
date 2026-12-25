'use client';
import { useId, useLayoutEffect, useRef, useState, type ComponentPropsWithRef, type KeyboardEvent, type MouseEvent, type ReactElement } from 'react';
import { Button } from '../button/Button.tsx';
import { Combobox } from '../combobox/Combobox.tsx';
import { DAY_NAMES } from '../date-picker/calendar.ts';
import { refuseSecondPress } from '../second-press.ts';
import type { ListOption } from '../select/options.ts';
import { Select } from '../select/Select.tsx';
import { textOf, textOr } from '../text.ts';
import { TextField } from '../text-field/TextField.tsx';
import { TimePicker } from '../time-picker/TimePicker.tsx';
import { useOpen, type OpenProps } from '../use-open.ts';
import { cronOf, draftOf, problemOf, wordsOf, zoneWords, type Draft, type Mode } from './schedule.ts';

export interface ScheduleEditorProps extends OpenProps, Omit<ComponentPropsWithRef<'div'>, 'children'> {
  /** What runs by it, for the names of its buttons: "night-reconcile". With another one the changes to the one before are dropped. */
  label: string;
  /** The schedule that is saved, as a cron expression of five parts. */
  cron: string;
  /** The zone that is saved, whose clock it goes by: "Asia/Yerevan". */
  timezone: string;
  /** The owner's own zone, which is called "local time". */
  localTimezone?: string;
  /** The current moment, from the host: how far a zone is from UTC changes with the season. */
  now: Date | string | number;
  /** The zones to choose from. Without them the zone is only shown. */
  timezones?: readonly ListOption[];
  /** Another zone was chosen. It is only saved with the rest, so `timezone` stays the one that is saved. */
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
  /** Whether another schedule stands in it than the one that is saved: for a host that asks before that is lost. */
  onDirtyChange?: (dirty: boolean) => void;
}

/** What is changed here, on top of what is saved. */
interface Changes {
  draft?: Draft;
  zone?: string;
  /** The zone that was saved when another one was chosen. A host may hand the choice back as `timezone` before it is saved. */
  zoneBefore?: string;
  /** The choices were used since the expression was left, so going back to it starts with theirs. */
  chose?: boolean;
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
    label, cron, timezone, localTimezone, now, timezones, onTimezoneChange, next, describe, validate, onSave, onReset, onDirtyChange,
    open: _open, defaultOpen: _defaultOpen, onOpenChange: _onOpenChange, className, ...rest
  } = props;
  const [open, setOpen] = useOpen(props);
  const [saved, zone] = [textOf(cron), textOf(timezone)];
  const id = useId();
  const what = textOr(label, 'this job');
  const box = useRef<HTMLDivElement>(null);
  const edit = useRef<HTMLButtonElement>(null);
  const [changed, setChanged] = useState<Changes>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<'save' | 'reset' | null>(null);

  const first = draftOf(saved);
  const draft = changed.draft ?? first;
  const inZone = changed.zone ?? zone;
  const change = (part: Partial<Draft>, chose = true) => {
    setChanged({ ...changed, draft: { ...draft, ...part }, chose });
    setError('');
  };

  const dirty = open && (inZone !== (changed.zoneBefore ?? zone) || (changed.draft !== undefined && (problemOf(draft) !== undefined || cronOf(draft) !== cronOf(first))));
  const tell = useRef(onDirtyChange);
  useLayoutEffect(() => { tell.current = onDirtyChange; });
  useLayoutEffect(() => tell.current?.(dirty), [dirty]); // at once: whoever leaves right after a key is asked

  /** What was sent last: when it comes back as the saved one, that is no news. */
  const [sent, setSent] = useState<string | null>(null);
  // Another job, or a schedule that somebody else saved: the changes were made to what is no longer there.
  const [seen, setSeen] = useState({ what, saved, zone });
  if (seen.what !== what || seen.saved !== saved || seen.zone !== zone) {
    setSeen({ what, saved, zone });
    const other = seen.what !== what;
    if (other || (!busy && ((seen.saved !== saved && saved !== sent) || (seen.zone !== zone && zone !== changed.zone)))) {
      setChanged({});
      setError('');
    }
    if (other) setBusy(null);
  }
  // Closed by the host: what was not saved does not come back with the next opening.
  if (!open && (changed.draft || changed.zone !== undefined)) setChanged({});

  /** What is there now, for an answer that comes later. */
  const latest = useRef({ what, changed });
  useLayoutEffect(() => { latest.current = { what, changed }; });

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
    /** Whether it still shows the job that this is the answer for. */
    const here = () => latest.current.what === what;
    try {
      await action();
      if (!here()) return;
      // What was changed in the meantime is not saved yet, so it stays open.
      if (latest.current.changed === changed) turn(false);
    } catch (e) {
      if (here()) setError(textOf(e instanceof Error ? e.message : e) || 'It could not be saved. Try again.');
    } finally {
      if (here()) setBusy(null);
    }
  };
  const save = (press: MouseEvent) => {
    // A time that can't be read says so itself, and the one from before is not what is meant.
    const unread = box.current?.querySelector<HTMLInputElement>('input:invalid');
    if (unread) return unread.focus();
    const problem = problemOf(draft) ?? (draft.mode === 'custom' ? textOf(validate?.(cronOf(draft))) : '');
    if (problem) return setError(problem);
    // The same schedule keeps its own spelling.
    const written = !problemOf(first) && cronOf(draft) === cronOf(first) ? saved : cronOf(draft);
    refuseSecondPress(press.nativeEvent); // it closes, and the second one would hit what is under it
    if (written === saved && inZone === (changed.zoneBefore ?? zone)) return turn(false);
    setSent(written);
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
          {(words || saved) && zone !== localTimezone ? ` · ${zoneWords(zone, localTimezone, now)}` : ''}
          {textOf(next) ? ` · ${textOf(next)}` : ''}
        </span>
        <Button ref={edit} variant="quiet" aria-label={`Edit the schedule of ${what}`} onClick={(e) => { refuseSecondPress(e.nativeEvent); turn(true); }}>Edit</Button>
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
              // An expression starts with the one that the choices made. Who only looked at one of them finds their own again.
              onValueChange={(mode) => change({ mode: mode as Mode, ...(draft.mode !== 'custom' && changed.chose && !problemOf(draft) ? { custom: cronOf(draft) } : {}) }, draft.mode !== 'custom')}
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
                  setChanged({ ...changed, zone: to, zoneBefore: changed.zoneBefore ?? zone });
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
          {onReset ? <Button variant="quiet" busy={busy === 'reset'} onClick={(e) => { refuseSecondPress(e.nativeEvent); void send('reset', onReset); }}>Back to default</Button> : null}
          <Button variant="quiet" onClick={(e) => { if (busy) return; refuseSecondPress(e.nativeEvent); turn(false); }}>Cancel</Button>
        </div>
      </div>
    </div>
  );
}
