// Self-test of the Transcript: how a message is cut, what a search finds, and what each state says.
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { TIMEOUT, transcriptExamples } from './examples/transcript.tsx';
import { Transcript, type TranscriptEntry, type TranscriptProps } from './index.ts';
import { textInMarkup } from './markup-text.ts';
import { prepareAll } from './transcript/entries.ts';
import { cutAt, finder, hitsIn, MOST_HITS, piecesOf } from './transcript/words.ts';

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
};
const show = (props: Partial<TranscriptProps>) => render(createElement(Transcript, { label: 'Session', entries: [], ...props }));
const one = (entry: TranscriptEntry, props: Partial<TranscriptProps> = {}) => show({ entries: [entry], ...props });
const said = (text: unknown, props: Partial<TranscriptProps> = {}) => one({ kind: 'message', from: 'agent', time: '14:05', text: text as string }, props);
/** What the messages say, without the search above them. */
const body = (html: string) => textInMarkup(html.slice(html.indexOf('<ol ')));
const count = (html: string) => /<span data-part="count" role="status">(.*?)<\/span><(?:span|\/span)/.exec(html)?.[1] ?? '';
const marks = (html: string) => [...html.matchAll(/<mark data-hit="(\d+)"( data-now="")?>([^<]*)<\/mark>/g)].map((m) => [Number(m[1]), Boolean(m[2]), m[3]]);

test('examples: each one draws, and no name is used twice', () => {
  for (const e of transcriptExamples) assert.ok(render(e.node).length > 0, e.name);
  assert.equal(new Set(transcriptExamples.map((e) => e.name)).size, transcriptExamples.length);
});

test('a message is cut at its fences and its words of code, and at nothing else', () => {
  const shape = (text: string) => piecesOf(text).map((p) => [p.kind, p.text, ...(p.name === undefined ? [] : [p.name])]);
  assert.deepEqual(shape('a `b` c'), [['prose', 'a '], ['word', 'b'], ['prose', ' c']]);
  assert.deepEqual(shape('a ` b\nc ` d'), [['prose', 'a ` b\nc ` d']], 'a mark alone is text, and none reaches over the end of a line');
  assert.deepEqual(shape('x\n\n```src/a.ts\n1\n\n2\n```\n\ny'), [['prose', 'x'], ['code', '1\n\n2', 'src/a.ts'], ['prose', 'y']]);
  assert.deepEqual(shape('```\r\na\r\n~~~\r\n````\r\nb'), [['code', 'a\n~~~', ''], ['prose', 'b']], 'only its own mark, as long or longer, ends a fence');
  assert.deepEqual(shape('~~~~ \t a b \n~~~\n~~~~~ \t\nc'), [['code', '~~~', 'a b'], ['prose', 'c']], 'spaces after a mark are no name');
  assert.deepEqual(shape('```\na\n```\xa0\nb'), [['code', 'a\n```\xa0\nb', '']], 'only spaces and tabs may follow the mark that ends a fence');
  assert.deepEqual(shape('```\nno end'), [['code', 'no end', '']]);
  assert.deepEqual(shape('**a** <b>c</b> [d](e)\n# f'), [['prose', '**a** <b>c</b> [d](e)\n# f']]);
  assert.deepEqual([shape(''), shape('\n\n')], [[], []]);
});

test('a search takes every character to the letter, upper and lower case alike', () => {
  assert.deepEqual(cutAt('Loan, loan and LOANS', finder(' loan ')), ['', 'Loan', ', ', 'loan', ' and ', 'LOAN', 'S']);
  for (const query of ['a.b', 'a*b', '(a|b)', '[a-b]', 'a\\b', '$a', 'a/b-c', 'a{2}', '^a?']) {
    assert.equal(hitsIn(`x ${query} y`, finder(query)), 1, query);
    assert.equal(hitsIn('axb aab ab aa', finder(query)), query === 'ab' ? 1 : 0, query);
  }
  assert.equal(hitsIn('two  \n words', finder('two words')), 1, 'any space');
  assert.equal(hitsIn('İstanbul straße 😀😀', finder('straße')), 1);
  for (const none of ['', ' ', 'a', '😀']) assert.equal(finder(none), null, 'one character finds half of everything');
  assert.deepEqual(cutAt('abc', null), ['abc']);
});

test('hits are counted in the order they are read, also in folds, code and links, and one of them is the one the reader is at', () => {
  const html = show({ entries: TIMEOUT, defaultQuery: 'timeout' });
  // The third one stands in a fold that is closed: it counts, but shows only when the reader goes there.
  assert.match(textInMarkup(count(html)), /^timeout · 1 of 5/);
  assert.deepEqual(marks(html), [[0, true, 'timeout'], [2, false, 'timeout'], [3, false, 'timeout'], [4, false, 'timeout']]);
  assert.match(html, /<span data-part="line"><span>[^<]*\/\/ the <\/span><mark data-hit="3">timeout<\/mark><span> of a worker<\/span>/, 'in code too');
  assert.match(html, /data-copy="export function[^"]*the timeout of a worker/, 'copied without the marks');
  // The first hit opens its fold by itself.
  const inFold = show({ entries: TIMEOUT, defaultQuery: 'exceeded' });
  assert.match(inFold, /aria-expanded="true".*<span data-part="state">Failed<\/span><span data-part="result" dir="auto">Error: Timeout of 300s <mark data-hit="0" data-now="">exceeded</);
  assert.match(textInMarkup(count(show({ entries: TIMEOUT, defaultQuery: 'invoice' }))), /invoice · No matches/);
  assert.equal(count(show({ entries: TIMEOUT })), '');
  assert.match(show({ entries: TIMEOUT, query: 'gateway', defaultQuery: 'timeout' }), /value="gateway"/);
});

test('thousands of hits: the first ones are marked, and the words say so', () => {
  const html = said('ab '.repeat(MOST_HITS + 500), { defaultQuery: 'ab' });
  assert.equal(marks(html).length, MOST_HITS);
  assert.match(textInMarkup(count(html)), /1 of the first 1000/);
});

test('hits around code are numbered as they stand on the page', () => {
  const html = said('limit `limit`\n```\nlimit\nlimit\n```\nlimit', { defaultQuery: 'limit' });
  assert.deepEqual(marks(html).map(([at]) => at), [0, 1, 2, 3, 4]);
});

test('an entry that says the same keeps what was worked out, also as a new object and at another place', () => {
  const session = (): TranscriptEntry[] => [{ id: 'a', kind: 'message', from: 'me', text: 'one' }, { id: 'b', kind: 'tools', calls: [{ name: 'Read', input: 'x' }] }, { kind: 'gap', count: 2 }];
  const before = prepareAll(session());
  prepareAll(session(), before).forEach((one, i) => assert.equal(one, before[i]));
  const [b, c] = prepareAll([session()[1], { id: 'c', kind: 'event', text: 'x' }], before);
  assert.deepEqual([b === before[1], c.key], [true, 'id c']);
  const changed = prepareAll([{ id: 'a', kind: 'message', from: 'me', text: 'one two' }, { id: 'b', kind: 'tools', calls: [{ name: 'Read', input: 'x', result: 'y' }] }, { kind: 'gap', count: 3 }], before);
  changed.forEach((one, i) => assert.notEqual(one, before[i]));
  assert.deepEqual(changed[1].texts, ['Read · x', 'Read', 'x', 'y']);
  const twice = prepareAll([{ id: '1', kind: 'gap', count: 1 }, { id: '1', kind: 'gap', count: 2 }, { id: ' ', kind: 'gap', count: 3 }, { kind: 'gap', count: 4 }]);
  assert.equal(new Set(twice.map(({ key }) => key)).size, 4, 'one name for two entries, or none, never mixes them up');
});

test('texts are never markup, and no address runs anything', () => {
  const evil = '<img src=x onerror=1> [a](javascript:x)';
  const html = show({ defaultQuery: 'img', entries: [
    { kind: 'message', from: 'me', name: evil, time: evil, text: `${evil}\n\`${evil}\`\n\`\`\`${evil.replaceAll('`', '')}\n${evil}` },
    { kind: 'tools', calls: [{ name: evil, input: evil, result: evil, state: 'failed' }] }, { kind: 'tools', label: evil, calls: [] },
    { kind: 'event', text: evil, time: evil, href: 'javascript:alert(1)' }, { kind: 'event', text: 'x', href: 'data:text/html,x' },
  ] });
  assert.doesNotMatch(html, /<img|href=/);
  assert.match(one({ kind: 'event', text: 'Subagent started', href: '/sessions?session=x' }), /<a class="dodd-focus" data-part="link" href="\/sessions\?session=x">/);
});

test('tool calls: folded under words that say what ran, and how it ended', () => {
  const words = (entry: Partial<Extract<TranscriptEntry, { kind: 'tools' }>>) => textInMarkup(/<button type="button" class="dodd-focus" data-part="fold".*?<\/button>/s.exec(one({ kind: 'tools', calls: [], ...entry }))![0]);
  const call = (name: unknown, more = {}) => ({ name: name as string, ...more });
  assert.equal(words({ calls: [call('Read file', { input: 'payouts.ts\nsecond line' })] }), 'Read file · payouts.ts');
  assert.equal(words({ calls: [call('Read'), call('Run'), call('Read')] }), 'Ran 3 tools: Read 2, Run');
  assert.equal(words({ calls: [call('Read')], omitted: 4 }), 'Ran 5 tools: Read');
  assert.equal(words({ calls: [call(null), call({})] }), 'Ran 2 tools: Unnamed tool 2');
  assert.equal(words({ label: 'Ran tests', calls: [call('Run', { state: 'failed' }), call('Run', { state: 'refused' })] }), 'Ran tests1 failed1 refused');
  assert.match(one({ kind: 'tools', calls: [call('Run')] }), /aria-expanded="false"/);
});

test('every state says so in words', () => {
  const words = (props: Partial<TranscriptProps>) => textInMarkup(show(props));
  assert.equal(words({ entries: undefined }), 'Reading the session…');
  assert.equal(words({ entries: null }), 'Transcript unavailableIt could not be read.');
  for (const entries of [null, undefined]) assert.equal(words({ entries, reason: 'Codex could not be read.', onRetry: () => {} }), 'Transcript unavailableCodex could not be read.Retry');
  assert.equal(words({ entries: [], reason: 'Codex could not be read.' }), 'Transcript unavailableCodex could not be read.', 'a reason is never dropped');
  const beside = words({ entries: [{ kind: 'gap', count: 2 }], reason: 'Its end could not be read.', onRetry: () => {} });
  assert.match(beside, /Its end could not be read\.Retry.*2 messages are not shown$/, 'nor beside what was read');
  assert.doesNotMatch(beside, /unavailable/);
  assert.equal(words({ entries: null, gone: true, onRetry: () => {} }), 'This session is goneIts transcript was deleted, or it is on another machine.', 'nothing to try again');
  assert.equal(words({}), 'Nothing was said in this session.');
  assert.equal(words({ live: true }), 'Nothing was said yet.');
  assert.match(textInMarkup(said('x', { live: true })), /Working now$/);
  assert.match(textInMarkup(said('')), /Agent14:05This message has no text\./);
  for (const odd of [null, undefined, 5, {}]) assert.match(textInMarkup(said(odd)), /This message could not be read\./);
  assert.match(body(one({ kind: 'message', from: 'me', text: 'a', cut: true })), /^MeaThe rest of this message is not shown\.$/);
  const gap = (n: unknown) => body(one({ kind: 'gap', count: n as number }));
  assert.deepEqual([gap(1), gap(12), gap(NaN)], ['1 message is not shown', '12 messages are not shown', 'Some messages are not shown']);
});

console.log(`transcript: ${passed} passed`);
