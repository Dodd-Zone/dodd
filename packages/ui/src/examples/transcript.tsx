// One example per state of the Transcript, with made-up data.
import { useMemo, useState, type ReactElement } from 'react';
import { Button } from '../button/Button.tsx';
import { Transcript, type TranscriptEntry, type TranscriptProps } from '../transcript/Transcript.tsx';
import { emit, type Example } from './actions.tsx';

const LONG = 'services/payments/reconcile_every_partner_settlement_before_the_freeze_of_the_ledger_at_the_end_of_the_quarter.yaml';
const ARABIC = 'سياسة إعادة المحاولة (42)';

const LOAN: readonly TranscriptEntry[] = [
  { kind: 'message', from: 'me', time: '14:05', text: 'Check why the loan payout retry loop stopped after two attempts.' },
  { kind: 'tools', calls: [{ name: 'Read file', input: 'payouts.ts', result: '3 matches for loan' }] },
  { kind: 'event', text: 'Subagent started · Explore', href: '#session-explore' },
  { kind: 'message', from: 'agent', time: '14:06', text: 'I checked the retry handler. The loan payout job hits the default 300s timeout before the third attempt runs.' },
];
const RETRY = 'export function nextRetryDelayMs(attempt: number): number {\n  const backoffMs = 30_000 * Math.pow(4, attempt - 1);\n  return Math.min(backoffMs, 900_000); // the timeout of a worker\n}';
export const TIMEOUT: readonly TranscriptEntry[] = [
  { kind: 'message', from: 'me', time: '09:12', text: 'Bank B payouts started failing with a gateway timeout after two retries. Check the retry policy and see why the third attempt never runs.' },
  { kind: 'tools', label: 'Ran 4 tools: read 2 files, ran tests', calls: [
    { name: 'Read file', input: 'services/atlas-api/retry.ts' }, { name: 'Read file', input: 'services/atlas-api/worker.ts' },
    { name: 'Run', input: 'pnpm test retry', state: 'failed', result: 'Error: Timeout of 300s exceeded' }, { name: 'Run', input: 'git push', state: 'refused', result: 'Pushing needs an approval.' },
  ] },
  { kind: 'event', text: 'Subagent: Bank B log scan', href: '#session-scan', time: '09:15' },
  { kind: 'message', from: 'agent', time: '09:18', text: `The worker hits a hard 300s request timeout on Bank B settlement calls before the exponential backoff reaches the third attempt.\n\n\`\`\`services/atlas-api/retry.ts\n${RETRY}\n\`\`\`\n\nIncreasing the worker ceiling to 900s lets the retry schedule finish.` },
  { kind: 'gap', count: 12 },
  { kind: 'message', from: 'agent', name: 'Claude', time: '09:38', text: 'Confirmed. Bank B sends `Retry-After` on 504 timeout bursts, so I added a parser that honors it.' },
  { kind: 'event', text: 'Subagent finished: Bank B log scan', status: 'done', time: '09:41' },
];
const ODD: readonly TranscriptEntry[] = [
  { kind: 'message', from: 'me', name: ' ', time: null, text: `<script>alert(1)</script> &amp; **not bold** [a link](javascript:x)\n\n${LONG}` },
  { kind: 'message', from: 'agent', time: '09:20', text: ARABIC },
  { kind: 'message', from: 'agent', time: '09:21', text: '' },
  { kind: 'message', from: 'agent', time: '09:22', text: null },
  { kind: 'message', from: 'agent', time: '09:23', text: `A long answer begins here\n\`\`\`\n${LONG} ${LONG} ${LONG}`, cut: true },
  { kind: 'tools', calls: [{ name: LONG, input: `${LONG}\n${LONG}`, result: LONG, state: 'failed' }], omitted: 3 },
  { kind: 'event', text: `${LONG} ${ARABIC}`, href: 'javascript:alert(1)', status: 'failed' },
  { kind: 'gap', count: 1 },
];

const show = (name: string, props: Partial<TranscriptProps>): Example => ({ component: 'Transcript', name, frame: 'ex-read', node: <Transcript label={`Session, ${name}`} entries={LOAN} {...props} /> });
/** Every fifth entry is a tool call, and `result` is what came back from it. */
const talk = (count: number, result?: string): TranscriptEntry[] => Array.from({ length: count }, (_, i) => (i % 5 === 4
  ? { id: `entry-${i}`, kind: 'tools', calls: [{ name: 'Read file', input: `notes/${i}.md`, result }] }
  : { id: `entry-${i}`, kind: 'message', from: i % 5 === 0 ? 'me' : 'agent', time: '14:05', text: `Message ${i + 1}${i % 100 === 0 ? ' about the ledger' : ''}. Every attempt keeps its key, so a transfer is never sent twice.` }));

/** A session that goes on. */
function LiveSession(): ReactElement {
  const [count, setCount] = useState(24);
  const [live, setLive] = useState(true);
  const entries = useMemo(() => talk(count, Array.from({ length: 12 }, (_, i) => `Line ${i + 1} of the notes`).join('\n')), [count]);
  return (
    <div className="ex-stack">
      <div className="ex-line"><Button onClick={() => setCount(count + 2)}>Say more</Button><Button onClick={() => setLive(false)}>End</Button></div>
      <div className="ex-full ex-transcript-panel"><Transcript label="Live session" entries={entries} live={live} onQueryChange={(query) => emit(`search ${query}`)} write={(value) => emit(`copied ${value.length}`)} /></div>
    </div>
  );
}

/** A very long session. Drawn when asked for, because it is a lot. */
export function LongSession({ count = 5_000 }: { count?: number }): ReactElement {
  const [entries, setEntries] = useState<TranscriptEntry[]>();
  return (
    <div className="ex-stack">
      <div className="ex-line"><Button onClick={() => setEntries(talk(count))}>Open the session</Button><Button onClick={() => setEntries(talk((entries?.length ?? 0) + 1))}>Say more</Button></div>
      {entries ? <div className="ex-full"><Transcript label="Long session" entries={entries} /></div> : null}
    </div>
  );
}

/** A session that goes on, of which the host shows the beginning and the last ones: each new entry takes the place of an older one. */
export function SessionWithGap(): ReactElement {
  const [count, setCount] = useState(40);
  const all = talk(count, 'Line 1 of the notes\nLine 2 of the notes');
  const entries: TranscriptEntry[] = [...all.slice(0, 3), { id: 'left-out', kind: 'gap', count: count - 27 }, ...all.slice(-24)];
  return (
    <div className="ex-stack">
      <Button onClick={() => setCount(count + 1)}>Say more</Button>
      <div className="ex-full ex-transcript-panel"><Transcript label="Session with a gap" entries={entries} live /></div>
    </div>
  );
}

/** Can't be read at first. "Try again" reads it again, which takes a moment. */
export function SessionReadAgain(): ReactElement {
  const [entries, setEntries] = useState<readonly TranscriptEntry[] | null | undefined>(null);
  return <Transcript label="Session that is read again" entries={entries} onRetry={() => { setEntries(undefined); setTimeout(() => setEntries(LOAN), 200); }} />;
}

/** The searched word before, in and after code: the hits are counted down the page. */
export const AROUND_CODE = <Transcript label="Words around code" defaultQuery="limit" entries={[
  { id: 'a', kind: 'message', from: 'agent', time: '14:05', text: 'The limit is `limit` here.\n\n```limits.ts\nconst limit = 4;\nuse(limit);\n```\n\nThis limit holds.\n\n```\nlimit\n```\nNo other limit.' },
  { id: 'b', kind: 'message', from: 'me', time: '14:06', text: 'Raise the limit.' },
]} />;

export const transcriptExamples: readonly Example[] = [
  show('with a search', { defaultQuery: 'loan' }),
  show('with every kind of entry', { entries: TIMEOUT }),
  { component: 'Transcript', name: 'words found in a panel', frame: 'ex-read', node: <div className="ex-transcript-panel"><Transcript label="Session with words found" entries={TIMEOUT} defaultQuery="timeout" /></div> },
  show('nothing found', { defaultQuery: 'invoice' }),
  show('odd and long texts', { entries: ODD, defaultQuery: 'every_partner' }),
  show('being read', { entries: undefined }),
  show('unavailable', { entries: null, reason: 'Codex keeps its sessions in a folder that could not be read. Check it in Settings, then try again.', onRetry: () => emit('retry') }),
  show('gone', { entries: null, gone: true }),
  show('empty', { entries: [] }),
  show('empty, with a reason', { entries: [], reason: 'Codex wrote this session in a form that can not be read yet.' }),
  show('read in part, with a reason and a way on', { reason: 'The last hour of this session could not be read.', onRetry: () => emit('retry') }),
  show('longer than the page', { entries: talk(60) }),
  show('live, nothing said', { entries: [], live: true }),
  { component: 'Transcript', name: 'live', frame: 'ex-read', node: <LiveSession /> },
];
