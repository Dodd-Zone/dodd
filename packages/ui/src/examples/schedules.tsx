// One example per state of the Schedule editor (sheet 03 Inputs, 15), with made-up data.
import { useState, type ReactElement } from 'react';
import { Button } from '../button/Button.tsx';
import { ScheduleEditor, type ScheduleEditorProps } from '../schedule-editor/ScheduleEditor.tsx';
import { emit, type Example } from './actions.tsx';

const NOW = '2026-12-22T08:00:00Z';
const ZONES = ['Asia/Yerevan', 'Europe/Berlin', 'America/New_York', 'UTC'].map((value) => ({ value, label: value.replace('_', ' ') }));

/** The host saves at once; the minute 13 is refused, as a server may do. */
function Job({ cron: first, ...rest }: Partial<ScheduleEditorProps> & { cron: string }): ReactElement {
  const [[cron, timezone], setSaved] = useState([first, 'Asia/Yerevan']);
  const save = async (next: string, zone: string) => {
    emit(`save:${next}:${zone}`);
    if (next.startsWith('13 ')) throw new Error('The server refused it. Choose another minute.');
    setSaved([next, zone]);
  };
  return (
    <ScheduleEditor
      label="night-reconcile"
      cron={cron}
      timezone={timezone}
      localTimezone="Asia/Yerevan"
      now={NOW}
      onSave={save}
      describe={(c) => (c === '*/30 * * * *' ? 'Every 30 min' : undefined)}
      validate={(c) => (c.split(/\s+/).length === 5 ? undefined : 'A cron expression has five parts, such as 0 9 * * 1.')}
      {...rest}
    />
  );
}

/** One editor for all jobs. This host keeps the chosen zone at once. */
function Jobs(): ReactElement {
  const [at, setAt] = useState(0);
  const [zone, setZone] = useState('Asia/Yerevan');
  const [name, cron] = [['night-reconcile', '0 14 * * 1'], ['weekly-digest', '0 8 * * *']][at];
  return (
    <div className="ex-stack">
      <ScheduleEditor label={name} cron={cron} timezone={zone} onTimezoneChange={setZone} timezones={ZONES} localTimezone="Asia/Yerevan" now={NOW} defaultOpen onSave={(next, to) => emit(`save:${name}:${next}:${to}`)} />
      <Button onClick={() => setAt(1 - at)}>The other job</Button>
    </div>
  );
}

/** A host that answers when a button is pressed. */
function SlowJob(): ReactElement {
  const [cron, setCron] = useState('0 11 * * *');
  const [answer, setAnswer] = useState<(() => void) | null>(null);
  const save = (next: string) => {
    emit(`save:${next}`);
    return new Promise<void>((resolve) => setAnswer(() => () => { setCron(next); resolve(); }));
  };
  return (
    <div className="ex-stack">
      <ScheduleEditor label="night-reconcile" cron={cron} timezone="Asia/Yerevan" localTimezone="Asia/Yerevan" now={NOW} defaultOpen onSave={save} />
      <Button onClick={() => answer?.()}>Answer</Button>
    </div>
  );
}

export const scheduleExamples: readonly Example[] = [
  { name: 'view', node: <Job cron="0 11 * * *" next="next run in 3h" /> },
  { name: 'edit', node: <Job cron="0 14 * * 1" defaultOpen onReset={() => emit('reset')} />, frame: 'ex-wide' },
  { name: 'with a zone to choose', node: <Job cron="30 9 * * 1-5" timezones={ZONES} defaultOpen onTimezoneChange={(v) => emit(`zone:${v}`)} />, frame: 'ex-wide' },
  { name: 'an expression with words of its host', node: <Job cron="*/30 * * * *" next="next run in 14 min" /> },
  { name: 'an expression without words', node: <Job cron="0 9 1-7 * 1" /> },
  { name: 'never scheduled', node: <Job cron="" /> },
  { name: 'view by the clock of another place', node: <ScheduleEditor label="report" cron="0 9 * * *" timezone="America/New_York" localTimezone="Asia/Yerevan" now={NOW} next="next run in 6h" onSave={() => undefined} /> },
  { name: 'one editor for every job', node: <Jobs />, frame: 'ex-wide' },
  { name: 'an answer that takes time', node: <SlowJob />, frame: 'ex-wide' },
  { name: 'by the clock of another place', node: <ScheduleEditor label="report" cron="5 * * * *" timezone="America/New_York" localTimezone="Asia/Yerevan" now={NOW} defaultOpen onSave={() => undefined} />, frame: 'ex-wide' },
].map((e) => ({ component: 'Schedule editor', ...e }));
