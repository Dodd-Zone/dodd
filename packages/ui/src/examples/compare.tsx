// One example per state of Compare files, with made-up data.
import { useState, type ReactElement } from 'react';
import { Button } from '../button/Button.tsx';
import { CompareFiles, type ComparedFile, type CompareFilesProps } from '../compare-files/CompareFiles.tsx';
import { emit, type Example } from './actions.tsx';

const LONG = 'services/payments/reconcile_every_partner_settlement_before_the_freeze_of_the_ledger_at_the_end_of_the_quarter.yaml';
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

export const compareExamples: readonly Example[] = [
  compare('unified', { files: [RETRY, { ...LIMITS, path: 'services/payments/retry.test.ts' }, { ...GLOSSARY, path: 'config.json' }] }),
  compare('split', { files: [RETRY], defaultLayout: 'split' }),
  compare('split with several files', { files: [POLICY, LIMITS, GLOSSARY], defaultLayout: 'split', sides: ['Approved', 'Proposed'] }),
  compare('every state of a file', { files: STATES }),
  compare('out of date and cut off', { files: [{ ...LIMITS, stale: 'NOVA has a newer version of this file. Ask for a new proposal.', cut: true }] }),
  compare('long stretches without a change', { files: [{ path: 'long.md', before: LONG_BEFORE, after: LONG_AFTER }] }),
  { component: 'Compare files', name: 'in a panel with a set height', frame: 'ex-full', node: <div className="ex-compare-panel"><CompareFiles files={[POLICY, LIMITS, GLOSSARY]} /></div> },
  { component: 'Compare files', name: 'narrow', frame: 'ex-full', node: <div className="ex-phone"><CompareFiles files={[POLICY, LIMITS, GLOSSARY]} defaultLayout="split" /></div> },
  compare('long words and odd texts', { files: [{ path: LONG, before: `\t${LONG} ${LONG} ${LONG}\n`, after: `\t<script>alert(1)</script> &amp; **${LONG}**\n${ARABIC}\n` }, { path: ' ', before: 'a', after: 'b' }], defaultLayout: 'split' }),
  compare('no files', { files: [] }),
  compare('files that could not be read', { files: null }),
  { component: 'Compare files', name: 'live', frame: 'ex-full', node: <Live /> },
];
