// The presets of Row: each one only fills its slots. A layout with the same name goes on the RowList.
import type { ReactElement } from 'react';
import { OwnerMark, type OwnerMarkProps } from '../owner-mark/OwnerMark.tsx';
import type { ProgressOptions } from '../progress/tree.ts';
import { Tag } from '../tag/Tag.tsx';
import { countOf, NO_TEXT, textOf } from '../text.ts';
import { Time } from '../time/Time.tsx';
import type { TimeInput } from '../time/words.ts';
import { WorkingNow, type WorkingNowProps } from '../working-now/WorkingNow.tsx';
import { Row, RowFact, type RowProps } from './Row.tsx';

type Moment = TimeInput['value'];
/** What every preset passes on to Row, and the clock its times are read against. */
type Preset = Omit<RowProps, 'meta' | 'progress' | 'note'> & Pick<TimeInput, 'now' | 'timeZone'>;

/** A time in a row is text: the row is a link already, and a time with its own control would be one more tab stop. The row shows the exact one. */
const time = (value: Moment, format: TimeInput['format'], { now, timeZone }: Pick<TimeInput, 'now' | 'timeZone'>) =>
  value === null || value === undefined || value === '' ? null : <Time value={value} now={now} timeZone={timeZone} format={format} exact="row" />;

export interface TaskRowProps extends Preset {
  owner: OwnerMarkProps['owner'];
  /** Leave it out for a finished task: a due date that has passed is shown as overdue. */
  due?: Moment;
  /** "P1". */
  priority?: string | null;
}

/** Task row: key, title, owner, due, priority, status. */
export function TaskRow({ owner, due, priority, now, timeZone, ...row }: TaskRowProps): ReactElement {
  return <Row {...row} meta={[<OwnerMark owner={owner} />, time(due, 'due', { now, timeZone }), priority ? <Tag kind="priority" label={priority} /> : null]} />;
}

export interface AgendaRowProps extends Omit<Preset, 'lead'> {
  /** The day it is due or planned for. */
  date: Moment;
  owner?: OwnerMarkProps['owner'];
}

/** Agenda row: the day first, then key, title, owner and status. Also for a roadmap step, whose key is its project's. */
export function AgendaRow({ date, owner, now, timeZone, ...row }: AgendaRowProps): ReactElement {
  return <Row {...row} lead={<Time value={date} now={now} timeZone={timeZone} format="agenda" exact="row" />} meta={[owner ? <OwnerMark owner={owner} /> : null]} />;
}

/** A count and the page that lists exactly what is counted. */
export interface RowCount {
  /** Missing or unreadable: "–", never 0. */
  count: number | null | undefined;
  href?: string | null;
  /** Why there may be more, in a few words: "Questions can't be read". The count is then a lower bound, "2+", and the row says why. A zero says nothing then: "–". */
  partial?: string | null;
}

/** A count in words, "9 open". Nothing is behind a zero, so that is text and no tab stop. */
function CountFact({ of: { count, href, partial }, words, warns = false, as }: { of: RowCount; words: (n: number | undefined) => string; warns?: boolean; as?: RowProps['as'] }): ReactElement {
  const why = textOf(partial);
  const read = countOf(count);
  const n = why && read === 0 ? undefined : read;
  return (
    <RowFact
      text={`${n ?? NO_TEXT}${n && why ? '+' : ''} ${words(n)}`} why={why && (n ? `At least ${n}: ${why}` : why)}
      href={n === 0 ? null : href} tone={n === 0 ? 'quiet' : warns && n ? 'attention' : 'normal'} as={as}
    />
  );
}

export interface ProjectRowProps extends Preset {
  /** One line about the project. */
  description?: string | null;
  open: RowCount;
  overdue: RowCount;
  dueToday: RowCount;
  decisions: RowCount;
  lastActivity?: Moment;
}

/** Project row: what is open, overdue, due today and to decide, each with its own link, then the last activity and the status. */
export function ProjectRow({ description, open, overdue, dueToday, decisions, lastActivity, now, timeZone, ...row }: ProjectRowProps): ReactElement {
  const fact = (of: RowCount, words: (n: number | undefined) => string, warns = false) => <CountFact of={of} words={words} warns={warns} as={row.as} />;
  return (
    <Row
      {...row}
      note={description}
      meta={[
        fact(open, () => 'open'), fact(overdue, () => 'overdue', true), fact(dueToday, () => 'due today'), fact(decisions, (n) => (n === 1 ? 'decision' : 'decisions'), true),
        time(lastActivity, 'ago', { now, timeZone }),
      ]}
    />
  );
}

export interface MissionRowProps extends Preset {
  /** Its checkpoints. */
  progress: Pick<ProgressOptions, 'total' | 'done' | 'running' | 'waiting' | 'blocked'>;
  /** The session that works on it now. Leave it out when none does. */
  session?: Pick<WorkingNowProps, 'startedAt' | 'finishedAt' | 'href'> | null;
  lastActivity?: Moment;
  /** What waits for the owner. Nothing is drawn for zero, also when more may wait: the list says that once, above its rows. */
  waiting?: RowCount;
}

/** Mission row: progress, an agent that works on it now, the last activity and what waits for the owner. Without a checkpoint it has no bar: "0 of 0" reads like work that is missing. */
export function MissionRow({ progress, session, lastActivity, waiting, now, timeZone, ...row }: MissionRowProps): ReactElement {
  return (
    <Row
      {...row}
      progress={progress.total === 0 ? null : { ...progress, label: 'Checkpoints', figure: 'of' }}
      meta={[
        session ? <WorkingNow {...session} now={now} timeZone={timeZone} as={row.as} /> : null,
        time(lastActivity, 'ago', { now, timeZone }),
        waiting && waiting.count !== 0 ? <CountFact of={waiting} words={() => 'waiting'} warns as={row.as} /> : null,
      ]}
    />
  );
}

export interface RoadmapRowProps extends Preset {
  /** Its steps. */
  progress: MissionRowProps['progress'];
  /** Missing or unreadable: "–", never 0. */
  streams: number | null | undefined;
  /** The one thing that is wrong with it: "Drifting: 3 steps". A blank one is none. */
  warning?: string | null;
  lastActivity?: Moment;
}

/** Roadmap row: its steps under the title, how many streams, at most one warning, the last activity and the status. */
export function RoadmapRow({ progress, streams, warning, lastActivity, now, timeZone, ...row }: RoadmapRowProps): ReactElement {
  const n = countOf(streams);
  return (
    <Row
      {...row}
      progress={{ ...progress, label: 'Steps', figure: 'of' }}
      meta={[`${n ?? NO_TEXT} ${n === 1 ? 'stream' : 'streams'}`, <RowFact text={warning} tone="warning" />, time(lastActivity, 'ago', { now, timeZone })]}
    />
  );
}
