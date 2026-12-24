// One example per kind and state of the reading components (sheet 08 Reading), with made-up data.
import { useState, type ReactElement } from 'react';
import { Button } from '../button/Button.tsx';
import { CodeBlock } from '../code-block/CodeBlock.tsx';
import { codeBlockHtml, type CodeBlockOptions } from '../code-block/tree.ts';
import { Document } from '../document/Document.tsx';
import { pictureHtml, pictureTree, type OutsidePictureOptions } from '../document/pictures.ts';
import { asCleanHtml, documentHtml, type DocumentOptions } from '../document/tree.ts';
import { toReact } from '../react.ts';
import { emit, type Example } from './actions.tsx';

const LONG = 'services/payments/reconcile_every_partner_settlement_before_the_freeze_of_the_ledger_at_the_end_of_the_quarter.yaml';
const ARABIC = 'سياسة إعادة المحاولة (42)';
const CHART = 'https://charts.example.com/retry.png';
const BADGE = 'https://badges.example.org/build.svg';

const doc = (name: string, options: DocumentOptions): Example => ({ component: 'Document', name, frame: 'ex-full', node: <Document {...options} />, html: documentHtml(options) });
const text = (name: string, html: string): Example => doc(name, { html: asCleanHtml(html) });

const POLICY = `<h1>Payments retry policy</h1>
<p>Failed payout requests use exponential backoff before entering dead-letter storage. Each attempt records the upstream status code and elapsed time.</p>
<p>Agents must preserve idempotency keys across retries so duplicate transfers cannot occur.</p>
<ul>
<li>Respect <code>Retry-After</code> headers on HTTP 429 responses</li>
<li>Cap total backoff delay at 15 minutes</li>
<li>Emit an alert if dead-letter depth exceeds 10 items</li>
</ul>
<table>
<thead>
<tr><th>Attempt</th><th align="right">Delay</th><th>Action</th></tr>
</thead>
<tbody><tr><td><code>1</code></td><td align="right">30s</td><td>Retry with same key</td></tr>
<tr><td><code>2</code></td><td align="right">120s</td><td>Retry and log warning</td></tr>
<tr><td><code>3</code></td><td align="right">900s</td><td>Move to dead-letter queue</td></tr>
</tbody></table>
<pre><code class="language-ts">export const MAX_BACKOFF_MS = 900_000;
export const MAX_ATTEMPTS = 3;
</code></pre>`;
const FIELDS = [{ name: 'type', value: 'mission' }, { name: 'project', value: 'ATLAS' }, { name: 'status', value: 'active' }, { name: 'updated', value: '2026-12-21' }];
const EVERYTHING = `<h1>${LONG}</h1><h2>Every kind of block</h2>
<p>A <strong>strong</strong> word, an <em>italic</em> one, <del>a deleted one</del>, <code>${LONG}</code> and <a href="#policy">a link</a>.</p>
<h3>Lists</h3>
<ol><li>First<ul><li>Below it</li><li>Another</li></ul></li><li><p>With a paragraph</p><p>and one more</p></li></ol>
<ul><li><input type="checkbox" disabled="" checked="" aria-label="Done"> Written</li><li><input type="checkbox" disabled="" aria-label="Open"> Reviewed</li></ul>
<ul><li><p><input type="checkbox" disabled="" aria-label="Open"> With space around it</p></li><li><p>Not a box</p></li></ul>
<blockquote><p>Retry only what is safe to repeat.</p><p>Everything else waits for a person.</p></blockquote>
<hr>
<table><thead><tr><th>Service</th><th>Path of its settings</th><th>Owner</th><th align="right">Attempts</th></tr></thead><tbody><tr><td>Payouts</td><td><code>${LONG}</code></td><td>Payments</td><td align="right">3</td></tr></tbody></table>
<pre><code>dodd run ${LONG} --attempts 3 --backoff 30s --dead-letter services/payments/dead-letter.yaml</code></pre>
<p>${ARABIC}</p>`;
/** Cleaned, but the renderer left the addresses in: the document holds them back by itself. */
const PICTURES = `<p>Before the chart.</p>
<p><img src="${CHART}" alt="Retry delay chart" title="December"></p>
<p>The worker status is <img src="${BADGE}" alt="build badge"> on the main branch.</p>
<p><a href="#ci"><img src="${BADGE}?of=ci" alt="CI state"></a> and <a href="#docs"><img src="//badges.example.org/docs.svg" alt=""> Docs</a></p>
<p><img src="https://charts.example.com/gone.png" alt=""></p>
<p><img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" alt="Built in"> <img src="https://examples.test/own.png" alt="Own"> <img src="own.png?a=1&amp;b=2" srcset="${CHART} 2x" alt="Beside the document"></p>`;

/** As a renderer writes it: placeholders in the HTML, and ordinary text after them. */
export const AFTER = `<p>Move the src folder, then set <code>src="a.png"</code> and <code>src = b</code>. See <a href="/x/src/y?src=1">the src folder</a>.</p>
<pre><code>cp -r src/ background/ && ls poster ${LONG} ${LONG}</code></pre>
<table><tbody><tr><td>src</td><td>${'background_'.repeat(30)}</td></tr></tbody></table>`;
const PLACEHOLDERS = (['idle', 'loading', 'failed'] as const).flatMap((state) => (['box', 'line'] as const).map((place) => `<p>${pictureHtml({ address: CHART, description: `${state} ${place}`, place, state })}</p>`)).join('');

/** Comments and texts that look like tags. A browser runs and asks for nothing here, and must not once the document has prepared it. */
export const LOOKALIKES = [
  ...['<!-- <b a=" -->', '<!x <b a=" >', '<?x <b a=" >', '</ <b a=" >'].flatMap((lead) => [
    `${lead}<p title="><pre onfocus=doddEvents.push('ran') autofocus tabindex=0 x">t</p>`,
    `${lead}<p title="><table onfocus=doddEvents.push('ran') autofocus tabindex=0 x">t</p>`,
    `${lead}<img src="//other.example.com/lead.png" alt="Lead">`,
  ]),
  '<img srcset="//sec\ufeffond.example.com/a.png 2x" alt="Second">',
  '<img srcset="https://examples.test,b.example.com/b.png 2x" alt="With a comma">',
  '<img srcset="a.png (, 1x), //c.example.com/c.png 2x" alt="After brackets">',
  `<img alt=a\u00a0src=x><img title=a\u00a0b="><img src="//other.example.com/space.png" alt="Space">`,
  ...['textarea', 'title', 'style', 'xmp', 'noscript'].map((name) => `<${name}><b a=" </${name}><p title="><pre onfocus=doddEvents.push('ran') autofocus tabindex=0 x">t</p><img src="//other.example.com/${name}.png" alt="${name}">`),
  '<svg><style><img src="//other.example.com/svg.png" alt="In a drawing"></style></svg>',
  '<svg><![CDATA[ <b a=" ]]><img src="//other.example.com/cdata.png" alt="After a drawing"></svg>',
];

/** The page draws itself again, and gets another document. */
function Live(): ReactElement {
  const [drawn, setDrawn] = useState(1);
  const [other, setOther] = useState(false);
  return (
    <div className="ex-stack">
      <div className="ex-line">
        <Button onClick={() => setDrawn(drawn + 1)}>Draw again</Button>
        <Button onClick={() => setOther(!other)}>Another document</Button>
        <span>{`Drawn ${drawn}`}</span>
      </div>
      <Document html={asCleanHtml(other ? '<p>Another text.</p>' : `<p>One chart.</p><p><img src="${CHART}" alt="Retry delay chart"></p>`)} fields={[{ name: 'drawn', value: drawn }]} />
    </div>
  );
}

const documents: Example[] = [
  doc('with details and its source', { html: asCleanHtml(POLICY), fields: FIELDS, source: { path: 'content/missions/2026-12-17-atlas/README.md', href: '#source-readme' } }),
  text('every kind of block', EVERYTHING),
  doc('below the title of a page', { html: asCleanHtml('<h1>Retry policy</h1><p>What it covers.</p><h2>Limits</h2><p>Three attempts.</p>'), headingLevel: 2 }),
  text('pictures from other websites', PICTURES),
  text('text after placeholders', PLACEHOLDERS + AFTER),
  text('empty', ' \n'),
  doc('could not be read', { html: null, source: { path: 'content/missions/2026-12-17-atlas/README.md' } }),
  doc('long and missing details', { html: asCleanHtml('<p>A short text.</p>'), fields: [{ name: LONG, value: LONG }, { name: ' ', value: null }, { name: 'attempts', value: 0 }, { name: 'tags', value: ['payments', 'retries'] }, { name: 'watchers', value: [] }, { name: 'reviewed', value: false }, { name: 'due', value: new Date('2026-12-24') }], source: { path: LONG } }),
  text('right to left', `<h2>${ARABIC}</h2><p>${ARABIC}</p><ul><li>${ARABIC}</li><li><input type="checkbox" disabled="" aria-label="Open"> ${ARABIC}</li></ul>`),
  { component: 'Document', name: 'live', frame: 'ex-full', node: <Live /> },
];

const picture = (name: string, options: Partial<OutsidePictureOptions>): Example => {
  const all: OutsidePictureOptions = { address: CHART, description: 'Retry delay chart', place: 'box', ...options };
  return { component: 'Picture from another website', name, frame: 'ex-read', node: toReact(pictureTree(all)), html: pictureHtml(all) };
};
const pictures: Example[] = [
  picture('not loaded', {}),
  picture('loading', { state: 'loading' }),
  picture('failed', { state: 'failed' }),
  picture('without a description', { description: ' ' }),
  picture('in a line', { place: 'line', address: BADGE, description: 'build badge' }),
  picture('in a line, loading', { place: 'line', address: BADGE, description: 'build badge', state: 'loading' }),
  picture('in a line, failed', { place: 'line', address: BADGE, description: null, state: 'failed' }),
  picture('long and right to left', { address: `https://${'a-very-long-name-of-a-website.'.repeat(4)}example.com/a.png`, description: `${LONG} ${ARABIC}` }),
];

const RETRY = `export function nextDelayMs(attempt: number): number {
  const raw = 30_000 * Math.pow(4, attempt - 1);
  return Math.min(raw, 900_000);
}
`;
const code = (name: string, options: CodeBlockOptions): Example => ({ component: 'Code block', name, frame: 'ex-read', node: <CodeBlock {...options} />, html: codeBlockHtml(options) });
const codes: Example[] = [
  code('with its path', { code: RETRY, name: 'services/payments/retry.ts' }),
  code('one line', { code: 'dodd doctor --ws .' }),
  code('long lines and a long name', { code: `${LONG} ${LONG} ${LONG}\n\n\t<script>alert(1)</script> &amp; ${ARABIC}\r\nlast`, name: LONG }),
  code('more than a hundred lines', { code: Array.from({ length: 101 }, (_, i) => `line ${i + 1}`).join('\n'), name: 'long.txt' }),
  { component: 'Code block', name: 'cut at a set height', frame: 'ex-read', node: <div className="ex-code-panel"><CodeBlock code={Array.from({ length: 40 }, (_, i) => `line ${i + 1}`).join('\n')} name="cut.txt" /></div> },
  code('without numbers', { code: RETRY, name: 'retry.ts', numbers: false }),
  code('empty', { code: '', name: 'notes.txt' }),
  code('could not be read', { code: null, name: 'services/payments/retry.ts' }),
  { component: 'Code block', name: 'live', frame: 'ex-read', node: <CodeBlock code={RETRY} name="retry.ts" write={(value) => emit(`copied ${JSON.stringify(value)}`)} /> },
];

export const readingExamples: readonly Example[] = [...documents, ...pictures, ...codes];
