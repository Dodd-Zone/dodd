import type { ElementType, ReactElement } from 'react';
import { toReact } from '../react.ts';
import { glyphTree } from '../status/glyphs.ts';
import { isSafeHref } from '../text-link/tree.ts';
import { elapsed, timeWords, type TimeInput } from '../time/words.ts';

interface Active {
  /** When the session started. */
  startedAt: TimeInput['value'];
  /** The session's page. */
  href: string;
  /** The host's router link. */
  as?: ElementType;
}

interface Finished {
  finishedAt: TimeInput['value'];
  timeZone: string;
}

export type WorkingNowProps = (Active | Finished) & { now: TimeInput['now']; className?: string };

/** Working now: an agent session is active, with a link to it, or ended a short while ago. Style it with `working-now.css`. */
export function WorkingNow({ now, className, ...props }: WorkingNowProps): ReactElement {
  const root = className ? `dodd-working-now ${className}` : 'dodd-working-now';
  if ('finishedAt' in props) {
    const ended = timeWords({ value: props.finishedAt, now, timeZone: props.timeZone });
    return <span className={root} data-state="finished">Finished{ended ? <> <time dateTime={ended.dateTime}>{ended.text}</time></> : null}</span>;
  }
  const { startedAt, href, as: Link = 'a' } = props;
  const passed = elapsed(startedAt, now);
  const inside = (
    <>
      <span data-part="glyph" aria-hidden="true">{toReact(glyphTree('running'))}</span>
      <span data-part="label">{`Agent working now${passed ? ` · ${passed}` : ''}`}</span>
    </>
  );
  if (!isSafeHref(href)) return <span className={root} data-state="active">{inside}</span>;
  return <Link className={`${root} dodd-focus`} data-state="active" href={href}>{inside}</Link>;
}
