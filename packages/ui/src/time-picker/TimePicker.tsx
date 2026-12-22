'use client';
import { useEffect, useRef, type KeyboardEvent, type ReactElement } from 'react';
import { TypedField, type Panel, type TypedValueProps } from '../typed-field/TypedField.tsx';
import type { OpenProps } from '../use-open.ts';
import { clock, parseTime } from './clock.ts';

export interface TimePickerProps extends TypedValueProps, OpenProps {
  /** Stands before the time and names the field. Leave it out in a Field. */
  label?: string;
  /** Minutes between two choices in the list. Any other minute can be typed. */
  step?: 5 | 10 | 15 | 30;
}

/**
 * Time picker: a time of the clock as "14:30", with 24 hours and no zone, typed or picked. `className` goes to the wrapper, every other
 * prop to the `<input>`. Style it with `time-picker.css`, `typed-field.css` and the CSS of Combobox.
 */
export function TimePicker({ step = 15, ...rest }: TimePickerProps): ReactElement {
  return (
    <TypedField
      component="TimePicker"
      placeholder="09:00"
      {...rest}
      icon="clock"
      mono
      parse={parseTime}
      unreadable="Not a time. Write it like 14:30."
      panel={(panel) => <Clock {...panel} step={step} />}
    />
  );
}

const HOURS = Array.from({ length: 24 }, (_, i) => i);
type Column = 'hour' | 'minute';

function Clock({ draft, type, pick, step }: Panel & { step: number }): ReactElement {
  const [hour, minute] = draft ? draft.split(':').map(Number) : [undefined, undefined];
  const minutes = Array.from({ length: Math.ceil(60 / step) }, (_, i) => i * step);
  if (minute !== undefined && !minutes.includes(minute)) minutes.push(minute);
  minutes.sort((a, b) => a - b);
  // With nothing chosen the keys start at nine.
  const [h, m] = [hour ?? 9, minute ?? 0];
  const box = useRef<HTMLDivElement>(null);
  const next = useRef<Column | null>(null);
  // Not a layout effect: that comes before the box is shown, and there is nothing to scroll yet.
  useEffect(() => {
    for (const option of Array.from(box.current?.querySelectorAll<HTMLElement>("[tabindex='0']") ?? [])) {
      const list = option.parentElement!;
      list.scrollTop += option.getBoundingClientRect().top - list.getBoundingClientRect().top - (list.clientHeight - option.offsetHeight) / 2;
      if (option.dataset.column === next.current) option.focus({ preventScroll: true });
    }
    next.current = null;
  }, [h, m]);

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const column = (e.target as HTMLElement).dataset.column as Column | undefined;
    if (!column || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Enter' || e.key === ' ') pick(clock(h, m));
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      box.current?.querySelector<HTMLElement>(`[tabindex='0'][data-column='${column === 'hour' ? 'minute' : 'hour'}']`)?.focus({ preventScroll: true });
    } else {
      const all = column === 'hour' ? HOURS : minutes;
      const index = all.indexOf(column === 'hour' ? h : m);
      const to = { ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: all.length - 1 }[e.key];
      if (to === undefined) return;
      if (to in all) {
        next.current = column;
        type(column === 'hour' ? clock(all[to], m) : clock(h, all[to]));
      }
    }
    e.preventDefault();
  };
  const column = (name: Column, all: number[], at: number, chosen: number | undefined) => (
    <div role="listbox" aria-label={name === 'hour' ? 'Hour' : 'Minute'} data-part="column">
      {all.map((n) => (
        <div
          key={n}
          role="option"
          className="dodd-focus"
          data-part="choice"
          data-column={name}
          data-current={(name === 'hour' && n === at) || undefined}
          tabIndex={n === at ? 0 : -1}
          aria-selected={n === chosen}
          // The minute comes last, so it ends it; an hour is only written.
          onClick={(e) => (name === 'hour' ? type(clock(n, m)) : pick(clock(h, n), e))}
        >
          {String(n).padStart(2, '0')}
        </div>
      ))}
    </div>
  );
  return (
    <div ref={box} data-part="clock" onKeyDown={onKeyDown}>
      {column('hour', HOURS, h, hour)}
      {column('minute', minutes, m, minute)}
    </div>
  );
}
