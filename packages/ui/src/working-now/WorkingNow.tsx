import type { ElementType, ReactElement } from 'react';
import { toReact } from '../react.ts';
import { glyphTree } from '../status/glyphs.ts';
import { isSafeHref } from '../text-link/tree.ts';
import { elapsed, timeWords, type TimeInput } from '../time/words.ts';

/** The record of one session, as it comes from data. */
export interface WorkingNowProps extends Pick<TimeInput, 'now' | 'timeZone'> {
  startedAt?: TimeInput['value'];
  /** Empty, null or left out while the session is active. */
  finishedAt?: TimeInput['value'];
  /** The session's page. */
  href?: string | null;
  /** The host's router link. */
  as?: ElementType;
  className?: string;
}

/**
 * Working now: an agent session is active, with a link to it, or ended a short while ago. A start that is missing, unreadable, ahead
 * of now or after the end is an unknown state, never an active session. Style it with `working-now.css`.
 */
export function WorkingNow({ startedAt, finishedAt, href, now, timeZone, as: Link = 'a', className }: WorkingNowProps): ReactElement {
  const root = className ? `dodd-working-now ${className}` : 'dodd-working-now';
  const [began, ended] = [startedAt, finishedAt].map((value) => timeWords({ value, now, timeZone, format: 'ago' }));
  const over = finishedAt !== undefined && finishedAt !== null && finishedAt !== '';
  const contradicts = began && ended && ended.dateTime < began.dateTime.slice(0, ended.dateTime.length);
  if (over && !contradicts) {
    return <span className={root} data-state="finished">Finished{ended ? <> <time dateTime={ended.dateTime}>{ended.text}</time></> : ', time unknown'}</span>;
  }
  const active = began && !over;
  const passed = elapsed(startedAt, now);
  const inside = (
    <>
      {active ? <span data-part="glyph" aria-hidden="true">{toReact(glyphTree('running'))}</span> : null}
      <span data-part="label">{active ? `Agent working now${passed ? ` · ${passed}` : ''}` : 'Session state unknown'}</span>
    </>
  );
  const state = active ? 'active' : 'unknown';
  if (!href || !isSafeHref(href)) return <span className={root} data-state={state}>{inside}</span>;
  return <Link className={`${root} dodd-focus`} data-state={state} href={href}>{inside}</Link>;
}
