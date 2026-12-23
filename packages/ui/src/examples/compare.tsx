// One example per state of Compare files and of Log, with made-up data.
import { useState, type ReactElement } from 'react';
import { Button } from '../button/Button.tsx';
import { CompareFiles, type ComparedFile, type CompareFilesProps } from '../compare-files/CompareFiles.tsx';
import { Log, type LogProps } from '../log/Log.tsx';
import { TextLink } from '../text-link/TextLink.tsx';
import { emit, type Example } from './actions.tsx';

const LONG = 'services/payments/reconcile_every_partner_settlement_before_the_freeze_of_the_ledger_at_the_end_of_the_quarter.yaml';
const LONG_WARNING = 'NOVA has a newer version of this file, and three other proposals change it too. Ask for a new proposal before you decide, or approve the others first and compare this one again.';
const ARABIC = 'سياسة إعادة المحاولة (42)';

const POLICY_BEFORE = `# ORBIT Webhook Retry Policy

## Backoff schedule
Deliveries retry up to 4 times over 60 minutes.
Fixed delay between attempts is 15 minutes.

## Rate-limited endpoints
Treat HTTP 429 the same as a 5xx response.

## Dead-letter handling
Drop payloads after the final attempt expires.
`;
const POLICY_AFTER = `# ORBIT Webhook Retry Policy

## Backoff schedule
Deliveries retry up to 6 times using exponential
backoff with full jitter across a 6-hour window.

Initial delay starts at 30s and doubles per attempt.
Maximum per-attempt delay is capped at 90 minutes.

## Rate-limited endpoints
Honor the upstream Retry-After header on HTTP 429
when present, clamped to the 90-minute cap.
Do not count 429 delays against the 5xx error budget.

## Dead-letter handling
Move exhausted payloads to the dead-letter queue
with the last status code and attempt timestamps.
Retain dead-letter records for 14 days for replay.
`;
const RETRY: ComparedFile = {
  path: 'services/payments/retry.ts', firstLine: 12,
  before: 'const baseDelay = 30_000;\nreturn Math.min(baseDelay * attempt, 300_000);\n}\n',
  after: 'const baseDelay = 30_000;\nconst backoff = baseDelay * Math.pow(4, attempt - 1);\nreturn Math.min(backoff, 900_000);\n}\n',
};
const POLICY: ComparedFile = { path: 'knowledge/retry-policy.md', before: POLICY_BEFORE, after: POLICY_AFTER };
const LIMITS: ComparedFile = { path: 'knowledge/limits.md', before: 'Attempts: 4\nWindow: 60 min\n', after: 'Attempts: 6\nWindow: 6 h\n' };
const GLOSSARY: ComparedFile = { path: 'knowledge/glossary.md', before: null, after: '# Glossary\n\nJitter: a random part of a delay.\nBackoff: a delay that grows.\n' };
/** Every state a file can have, one after another. */
export const STATES: readonly ComparedFile[] = [
  POLICY,
  GLOSSARY,
  { path: 'knowledge/old-policy.md', before: 'Retry three times.\nThen stop.\n', after: null },
  { path: 'knowledge/retry/limits.md', from: 'knowledge/limits.md', before: 'Attempts: 4\n', after: 'Attempts: 6\n' },
  { ...LIMITS, path: 'knowledge/based-on-an-old-version.md', stale: true },
  { path: 'knowledge/very-long.md', before: 'one\n', after: 'one\ntwo\nthree\n', cut: true },
  { path: 'knowledge/old-and-long.md', before: 'one\n', after: 'one\ntwo\n', stale: true, cut: true },
  { path: 'assets/retry-chart.png', before: null, after: null, fault: 'A picture has no lines to compare.' },
  { path: 'knowledge/locked.md', before: undefined, after: 'Attempts: 6\n' },
  { path: 'knowledge/line-ends.md', before: 'one\r\ntwo\r\n', after: 'one\ntwo' },
  { path: 'knowledge/moved/same.md', from: 'knowledge/same.md', before: 'one\n', after: 'one\n' },
  { path: 'knowledge/empty.md', before: null, after: '' },
];
const numbered = (from: number, to: number, word: string) => Array.from({ length: to - from + 1 }, (_, i) => `${word} ${from + i}`);
const LONG_BEFORE = numbered(1, 240, 'line').join('\n');
const LONG_AFTER = LONG_BEFORE.replace('line 60\n', 'line sixty\n').replace('line 200\n', 'line 200\nline 200 and a half\n');

const compare = (name: string, props: CompareFilesProps, frame = 'ex-full'): Example => ({ component: 'Compare files', name, frame, node: <CompareFiles {...props} /> });

/** The host holds the file and the layout, and draws itself again. */
function Live(): ReactElement {
  const [file, setFile] = useState(0);
  const [drawn, setDrawn] = useState(1);
  return (
    <div className="ex-stack">
      <div className="ex-line"><Button onClick={() => setDrawn(drawn + 1)}>Draw again</Button><Button onClick={() => setFile(1)}>Second file</Button><span>{`Drawn ${drawn}`}</span></div>
      <div className="ex-full"><CompareFiles files={[{ ...POLICY }, { ...LIMITS }]} file={file} onFileChange={(next) => { emit(`file ${next}`); setFile(next); }} onLayoutChange={(layout) => emit(layout)} /></div>
    </div>
  );
}

/** Two texts of `lines` lines; every tenth line differs, or every one. Drawn when asked for, because it is a lot. */
export function LongComparison({ lines = 5_000 }: { lines?: number }): ReactElement {
  const [every, setEvery] = useState(0);
  const texts = every ? [numbered(1, lines, 'before'), numbered(1, lines, 'before').map((line, i) => (i % every ? line : `after ${i + 1}`))] : [];
  return (
    <div className="ex-stack">
      <div className="ex-line"><Button onClick={() => setEvery(10)}>Some lines</Button><Button onClick={() => setEvery(1)}>All lines</Button></div>
      {every ? <div className="ex-full"><CompareFiles key={every} files={[{ path: 'long.md', before: texts[0].join('\n'), after: texts[1].join('\n') }, LIMITS]} /></div> : null}
    </div>
  );
}

const FAILED = '14:06:11 Connecting to staging worker pool\n14:06:15 Attempt 3 timed out after 300s\n14:06:18 ERROR Retry limit exceeded for ATLAS-142 (exit code 1)\n';
const RUNNING = '14:05:01 Starting test suite for ATLAS-142\n14:05:04 Running 14 assertions in retry.test.ts\n14:05:09 Waiting for mock webhook server…\n';
const ODD_LOG = `2026-12-22T03:00:01.481Z ${LONG} ${LONG}\n\u001b[32mok\u001b[0m 12 checks\n\tat run (retry.ts:14)\n<script>alert(1)</script> &amp; ${ARABIC}\nstep 1\rstep 2\r\nhidden\u202e\n\nTypeError: x is undefined\n`;

const log = (name: string, props: Partial<LogProps>): Example => ({ component: 'Log', name, frame: 'ex-read', node: <Log label={`Log, ${name}`} text={FAILED} whole {...props} /> });

/** A run that goes on writing. The host asks for its log again and again, and has the whole of it or only its last `most` lines. */
function RunningLog({ most = Infinity }: { most?: number }): ReactElement {
  const [count, setCount] = useState(30);
  const [status, setStatus] = useState('Running');
  const [run, setRun] = useState(1);
  const text = Array.from({ length: count }, (_, i) => `03:00:${String(i % 60).padStart(2, '0')} Step ${i + 1}\n`).slice(-most).join('');
  return (
    <div className="ex-stack">
      <div className="ex-line"><Button onClick={() => setCount(count + 5)}>Write more</Button><Button onClick={() => setStatus('Failed')}>Fail</Button><Button onClick={() => setRun(run + 1)}>Another run</Button></div>
      <div className="ex-full ex-log-panel"><Log label={`Log of maintenance-review, run ${run}`} text={text} whole={most === Infinity} status={status} write={(value) => emit(`copied ${value.split('\n').length - 1} lines`)} /></div>
    </div>
  );
}

/** Can't be read at first. "Try again" fetches it again, which takes a moment. */
export function LogReadAgain(): ReactElement {
  const [text, setText] = useState<string | null | undefined>(null);
  return <Log label="Log that is fetched again" text={text} whole onRetry={() => { setText(undefined); setTimeout(() => setText(FAILED), 200); }} />;
}

const logs: Example[] = [
  log('running', { text: RUNNING, status: 'Running' }),
  log('failed', { status: 'Failed' }),
  log('finished', { text: '03:00:01 Starting maintenance-review\n03:04:12 Wrote the report\n', status: 'Success' }),
  log('cut off', { whole: false, status: 'Failed' }),
  log('cut off, with a way to the whole log', { whole: false, status: 'Failed', note: <>These are its last 3 lines. The whole log is in logs/atlas-142.log on the computer that ran it. <TextLink href="/jobs/retry" label="Open the run" /></> }),
  log('fetching', { text: undefined, status: 'Done' }),
  log('unavailable', { text: null }),
  log('unavailable, with a reason and a way on', { text: null, status: 'Failed', reason: 'The file of this run could not be read. Try again in a moment.', onRetry: () => emit('retry') }),
  log('empty', { text: '', status: 'Done' }),
  log('running, nothing written', { text: '', status: 'Running' }),
  log('long and odd lines', { text: ODD_LOG }),
  log('thousands of lines', { text: Array.from({ length: 4_500 }, (_, i) => `line ${i + 1}`).join('\n'), className: 'ex-log-panel' }),
  { component: 'Log', name: 'live', frame: 'ex-read', node: <RunningLog /> },
  { component: 'Log', name: 'live, only its end', frame: 'ex-read', node: <RunningLog most={30} /> },
];

export const compareExamples: readonly Example[] = [
  compare('unified', { files: [RETRY, { ...LIMITS, path: 'services/payments/retry.test.ts' }, { ...GLOSSARY, path: 'config.json' }] }),
  compare('split', { files: [RETRY], defaultLayout: 'split' }),
  compare('split with several files', { files: [POLICY, LIMITS, GLOSSARY], defaultLayout: 'split', sides: ['Approved', 'Proposed'] }),
  compare('every state of a file', { files: STATES }),
  compare('out of date and cut off', { files: [{ ...LIMITS, stale: 'NOVA has a newer version of this file. Ask for a new proposal.', cut: true }] }),
  compare('long stretches without a change', { files: [{ path: 'long.md', before: LONG_BEFORE, after: LONG_AFTER }] }),
  { component: 'Compare files', name: 'in a panel with a set height', frame: 'ex-full', node: <div className="ex-compare-panel"><CompareFiles files={[POLICY, LIMITS, GLOSSARY]} /></div> },
  {
    component: 'Compare files', name: 'long warnings in a panel with a set height', frame: 'ex-full',
    node: <div className="ex-compare-panel"><CompareFiles files={[{ ...POLICY, stale: `${LONG_WARNING} ${LONG_WARNING}`, cut: `${LONG_WARNING} ${LONG_WARNING} ${LONG_WARNING}` }]} /></div>,
  },
  { component: 'Compare files', name: 'narrow', frame: 'ex-full', node: <div className="ex-phone"><CompareFiles files={[POLICY, LIMITS, GLOSSARY]} defaultLayout="split" /></div> },
  compare('long words and odd texts', { files: [{ path: LONG, before: `\t${LONG} ${LONG} ${LONG}\n`, after: `\t<script>alert(1)</script> &amp; **${LONG}**\n${ARABIC}\n` }, { path: ' ', before: 'a', after: 'b' }], defaultLayout: 'split' }),
  compare('no files', { files: [] }),
  compare('hidden characters', { files: [{ path: 'knowledge/hidden.md', before: 'Retry 3 times\nOwner: ATLAS\nWait 5 min\r\n', after: 'Retry 3\u00a0times\nOwner: AT\u{e0041}LAS\u3164\nWait 5 min\n' }] }),
  compare('fetching', { files: undefined }),
  compare('files that could not be read', { files: null }),
  compare('files that could not be read, with a reason and a way on', { files: null, reason: 'The proposal was moved while it was read. Try again in a moment.', onRetry: () => emit('retry') }),
  { component: 'Compare files', name: 'live', frame: 'ex-full', node: <Live /> },
  ...logs,
];
