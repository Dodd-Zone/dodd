'use client';
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactElement } from 'react';
import { Button } from '../button/Button.tsx';
import { TypedField, type Panel, type TypedValueProps } from '../typed-field/TypedField.tsx';
import { isoDay } from '../time/words.ts';
import type { OpenProps } from '../use-open.ts';
import { addMonths, DAY_NAMES, dayName, dayOfValue, MONTH_NAMES, parseDate, parts, shortDate, weekday, weeksOf } from './calendar.ts';

export interface DatePickerProps extends TypedValueProps, OpenProps {
  /** Stands before the date and names the field: "Due 24 Dec". Leave it out in a Field. */
  label?: string;
  /** The day it is for the owner, "2026-12-22". Without it the day of the browser, which can be another one. */
  today?: string;
  /** The date has passed and something is still to do: it says so, in amber. */
  overdue?: boolean;
}

const browserDay = (): number => {
  const now = new Date();
  return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86_400_000;
};

/**
 * Date picker: a day as "2026-12-24", typed ("24 Dec", "24.12.", "tomorrow") or picked. `className` goes to the wrapper, every other prop to
 * the `<input>`. Style it with `date-picker.css` and the CSS of Combobox.
 */
export function DatePicker({ today, overdue, ...rest }: DatePickerProps): ReactElement {
  const now = dayOfValue(today ?? '') ?? browserDay();
  return (
    <TypedField
      component="DatePicker"
      placeholder="No date"
      {...rest}
      icon="calendar"
      parse={(text) => parseDate(text, now)}
      show={(value) => {
        const day = dayOfValue(value);
        return day === undefined ? value : `${shortDate(day, now)}${overdue ? ' · overdue' : ''}`;
      }}
      unreadable="Not a date. Write it like 24 Dec or 2026-12-24."
      attention={overdue}
      panel={(panel) => <Calendar {...panel} today={now} />}
    />
  );
}

function Calendar({ draft, optional, pick, today }: Panel & { today: number }): ReactElement {
  const chosen = dayOfValue(draft);
  /** The day that the arrow keys are on; its month is shown. */
  const [at, setAt] = useState(chosen ?? today);
  const [seen, setSeen] = useState(draft);
  if (seen !== draft) {
    setSeen(draft);
    if (chosen !== undefined) setAt(chosen);
  }
  const grid = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  useLayoutEffect(() => {
    if (moved.current) grid.current?.querySelector<HTMLElement>('[data-current]')?.focus({ preventScroll: true });
    moved.current = false;
  }, [at]);

  /** Another month: the day that has the focus goes, so the focus goes to the one that takes its place. */
  const turn = (months: number) => {
    moved.current = Boolean(grid.current?.contains(document.activeElement));
    setAt(addMonths(at, months));
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const months = e.shiftKey ? 12 : 1;
    const to = {
      ArrowLeft: at - 1, ArrowRight: at + 1, ArrowUp: at - 7, ArrowDown: at + 7,
      Home: at - weekday(at), End: at - weekday(at) + 6, PageUp: addMonths(at, -months), PageDown: addMonths(at, months),
    }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    if (dayOfValue(isoDay(to)) === undefined) return;
    moved.current = to !== at;
    setAt(to);
  };
  const [year, month] = parts(at);
  const title = `${MONTH_NAMES[month - 1]} ${year}`;
  return (
    <div data-part="calendar">
      <div data-part="month">
        <Button variant="quiet" icon="chevron-left" label="Previous month" onClick={() => turn(-1)} />
        <span data-part="month-name" aria-live="polite">{title}</span>
        <Button variant="quiet" icon="chevron-right" label="Next month" onClick={() => turn(1)} />
      </div>
      <div ref={grid} role="grid" aria-label={title} data-part="days" onKeyDown={onKeyDown}>
        <div role="row" data-part="week">
          {DAY_NAMES.map((name) => <span key={name} role="columnheader" aria-label={name} data-part="weekday">{name[0]}</span>)}
        </div>
        {weeksOf(at).map((week) => (
          <div key={week[0]} role="row" data-part="week">
            {week.map((day) => (
              <button
                key={day}
                type="button"
                role="gridcell"
                className="dodd-focus"
                data-part="day"
                data-outside={parts(day)[1] !== month || undefined}
                data-current={day === at || undefined}
                tabIndex={day === at ? 0 : -1}
                aria-current={day === today ? 'date' : undefined}
                aria-selected={day === chosen}
                aria-label={dayName(day)}
                onClick={(e) => pick(isoDay(day), e)}
              >
                {parts(day)[2]}
              </button>
            ))}
          </div>
        ))}
      </div>
      <div data-part="foot">
        <Button variant="quiet" onClick={(e) => pick(isoDay(today), e)}>Today</Button>
        {draft && optional ? <Button variant="quiet" onClick={(e) => pick('', e)}>Clear</Button> : null}
      </div>
    </div>
  );
}
