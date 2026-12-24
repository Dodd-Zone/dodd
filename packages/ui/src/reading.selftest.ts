// Self-test of the reading components: what the HTML of a document may ask for, and what each state says.
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { AFTER, LOOKALIKES, readingExamples } from './examples/reading.tsx';
import { textInMarkup } from './markup-text.ts';
import { asCleanHtml, CodeBlock, codeBlockHtml, Document, documentHtml, outsideAddress, pictureHtml, type DocumentOptions, type OutsidePictureOptions } from './index.ts';

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
};
const ODD = [null, undefined, NaN, {}, true, 5] as never[];
const doc = (html: string, options: Partial<DocumentOptions> = {}) => documentHtml({ html: asCleanHtml(html), ...options });
const inside = (html: string) => /<div data-part="text">([\s\S]*)<\/div><\/article>$/.exec(doc(html))![1];
/** An attribute a browser would fetch, with an address of another website. */
const ASKS = /\s(?:src|srcset|poster|background)\s*=\s*["']?[^"'>]*example/i;

test('examples: every plain form is byte for byte the React output, and no name is used twice', () => {
  for (const e of readingExamples) {
    const html = render(e.node);
    if (e.html !== undefined) assert.equal(e.html, html, `${e.component} · ${e.name}`);
    assert.doesNotMatch(html, ASKS, e.name);
  }
  assert.deepEqual([...new Set(readingExamples.filter((e) => e.html).map((e) => e.component))], ['Document', 'Picture from another website', 'Code block']);
  const names = readingExamples.map((e) => `${e.component} ${e.name}`);
  assert.equal(new Set(names).size, names.length);
});

test('Document: it takes only HTML the host calls clean, and turns nothing into markup itself', () => {
  // @ts-expect-error a plain string is not enough: the host has to say that it cleaned it
  const wrong: DocumentOptions = { html: '<p>Hi</p>' };
  assert.ok(wrong);
  assert.equal(inside('# Not a heading\n\n**not bold** &lt;b&gt;'), '# Not a heading\n\n**not bold** &lt;b&gt;', 'Markdown stays text, escaped text stays escaped');
  const plain = '<h2 id="a">A &amp; B</h2>\n<p title="$& $1 <b>">x</p>';
  assert.equal(inside(plain), plain, 'nothing is changed without a reason');
  for (const blank of ['', ' \n']) assert.match(doc(blank), /<p data-part="empty">This document is empty\.<\/p>/);
  for (const odd of ODD) assert.match(doc(odd), /<p data-part="empty">This document could not be read\.<\/p>/);
  const html = doc('<p>x</p>', { fields: [{ name: '<b>', value: '<i>' }], source: { path: '<u>', href: 'javascript:x' } });
  assert.doesNotMatch(html, /<[biu]>|javascript/);
});

test('Document: details count their fields, and a missing value says so', () => {
  assert.doesNotMatch(doc('<p>x</p>', { fields: [] }), /<details/);
  assert.match(doc('<p>x</p>', { fields: [{ name: 'a', value: 0 }] }), /1 field<.*<dd dir="auto">0</);
  for (const odd of ODD.slice(0, 3)) assert.match(doc('<p>x</p>', { fields: [{ name: odd, value: odd }, odd] }), /2 fields<.*Unnamed field<.*<dd dir="auto">–</);
  const shows = (value: unknown) => /<dd dir="auto">([^<]*)</.exec(doc('<p>x</p>', { fields: [{ name: 'a', value }] }))![1];
  const round: unknown[] = [];
  round.push(round);
  for (const [value, words] of [
    [true, 'Yes'], [false, 'No'], [['a', 2, true], 'a, 2, Yes'], [['a', null], 'a, –'], [[], 'None'], [{}, 'None'], [{ team: 'Payments', on: ['Mon', 'Tue'] }, 'team: Payments, on: (Mon, Tue)'],
    [new Date('2026-12-24'), '2026-12-24'], [new Date('2026-12-24T09:05:00Z'), '2026-12-24 09:05 UTC'], [new Date(NaN), '–'], [' ', '–'], ['<b>', '&lt;b&gt;'], [round, '((…))'],
  ] as const) assert.equal(shows(value), words);
  assert.match(doc('<p>x</p>', { source: { path: 'a/b.md', href: '/b' } }), /Source<\/span><span data-part="path"><a [^>]*href="\/b"/);
  assert.match(doc('<p>x</p>', { source: { path: 'a/b.md' } }), /<span data-part="path">a\/b\.md<\/span>/);
});

test('Document: every way to write the address of another website is held, whatever the cleaner left', () => {
  for (const src of ['https://example.com/a.png', 'HTTPS://EXAMPLE.com/a.png', '//example.com/a.png', 'https:example.com/a.png', 'https:/example.com/a.png', '\\\\example.com\\a.png', '/\t/example.com/a.png', ' https://example.com/a.png', 'https&colon;//example.com/a.png', 'https&#58;&#47;/example.com/a.png', '&sol;&sol;example.com/a.png', 'http://example.com/a.png?x=1&amp;y=2']) {
    for (const tag of [`<img src="${src}">`, `<img alt='a > b' src='${src}'/>`, `<IMG\nSRC = "${src}" alt="x">`, `<video poster="${src}"></video>`, `<img/src="${src}"/alt="x">`]) {
      assert.doesNotMatch(inside(tag), /\s(?:src|poster)\s*=/i, tag);
      assert.match(inside(tag), /data-held-(?:src|poster)/i, tag);
    }
  }
  for (const tag of ['<img src=https://example.com/a.png>', '<img src=https://example.com/a.png alt="open>', '<img src="a.png" srcset="b.png 1x, https://example.com/b.png 2x">', '<picture><source srcset="//example.com/a.webp"></picture>', '<table background="https://example.com/a.png"></table>', '<p title="<img">x</p><img src="//example.com/a.png">']) {
    assert.doesNotMatch(inside(tag), ASKS, tag);
  }
  // `srcset` ends an address at the space of HTML only. What the browser may read differently is held too.
  for (const srcset of ['//exa\ufeffmple.com/a.png', '//exa\u00a0mple.com/a.png 2x', 'a.png 1x,//example.com/a.png', 'a.png,, //example.com/a.png', 'a.png (, 1x) , //example.com/a.png', 'a.png (x, //example.com/a.png', 'a.png,b //example.com/a.png, //example.com/b.png', 'https://examples.test,example.com/a.png', 'https://,example.com/a.png', '//example.com:x/a.png']) {
    const held = inside(`<img srcset="${srcset}">`);
    // In brackets that never end, and as a description, it is no address.
    assert.equal(held.includes('data-held-srcset='), srcset !== 'a.png (x, //example.com/a.png', srcset);
  }
});

test('Document: pictures of the workspace stay as they are, and holding one never opens markup', () => {
  for (const tag of ['<img src="img/plan.png" alt="Plan">', '<img src="/a/b.png?x=1&amp;y=2">', '<img src="data:image/png;base64,//8AAA==">', '<img src="a.png" srcset="a.png 1x, b.png 2x">', '<img srcset="data:image/png;base64,//8AAA== 1x, b.png 2x">', '<a href="https://example.com/">x</a>', '<p title="<img src=https://example.com/a.png>">x</p>']) {
    assert.equal(inside(tag), tag);
  }
  // Text that looks like a tag inside a value is not touched, and what is added holds no text of the author.
  const trap = `<p title="<pre src=https://example.com/x onclick=x>">x</p>`;
  assert.equal(inside(trap), trap);
  const long = `<img alt="${'a '.repeat(50_000)}" src="https://example.com/a.png">${'<p>x</p>'.repeat(20_000)}`;
  const start = performance.now();
  assert.ok(inside(long).includes(' data-held-src='));
  assert.ok(performance.now() - start < 2_000, 'a long document takes no time');
});

test('Document: code and tables can be reached with the keyboard, and tables scroll in a box of their own', () => {
  assert.equal(inside('<pre class="x"><code>a</code></pre>'), '<pre role=group aria-label=Code tabindex=0  class="x"><code>a</code></pre>');
  assert.equal(inside('<table><tr><td><table></table></td></tr></table>'), '<div data-part=table role=group aria-label=Table tabindex=0><table><tr><td><div data-part=table role=group aria-label=Table tabindex=0><table></table></div></td></tr></table></div>');
  assert.equal(inside('</table>x'), '</table>x', 'an end without a start closes nothing of ours');
});

test('Document: headings count from the level the page gives, and lists take the direction of their text', () => {
  const at = (headingLevel: DocumentOptions['headingLevel'], html: string) => doc(html, { headingLevel }).split('<div data-part="text">')[1].slice(0, -'</div></article>'.length);
  assert.equal(at(2, '<h1>a</h1><H2 id="b">c</H2><h6>d</h6><hr><header>x</header>'), '<h1 aria-level=2 >a</h1><H2 aria-level=3  id="b">c</H2><h6 aria-level=6 >d</h6><hr><header>x</header>');
  // A text that begins with "##" leaves no level out: its highest heading is the first one. One in a comment does not count.
  assert.equal(at(3, '<!--<h1>--><h2>a</h2><h3>b</h3>'), '<!--<h1>--><h2 aria-level=3 >a</h2><h3 aria-level=4 >b</h3>');
  assert.equal(at(undefined, '<h1>a</h1>'), '<h1>a</h1>');
  for (const odd of [1, 7, 'x', null] as never[]) assert.throws(() => doc('<p>x</p>', { headingLevel: odd }), /unknown heading level/);
  assert.equal(render(createElement(Document, { html: asCleanHtml('<h1>a</h1>'), headingLevel: 3 })), doc('<h1>a</h1>', { headingLevel: 3 }));
  assert.equal(inside('<ul><li>a</li></ul><ol start=3><li>b</li></ol>'), '<ul dir=auto><li>a</li></ul><ol start=3 dir=auto><li>b</li></ol>');
  assert.equal(inside('<ul dir="rtl" title=\'a > b\' /><ul class="x">'), '<ul dir="rtl" title=\'a > b\' dir=auto /><ul class="x" dir=auto>', 'the first one counts');
  const trap = '<p title="><ul onfocus=x">t</p>';
  assert.equal(inside(trap), trap);
});

test('Document: comments, and texts that look like tags, never shift where a tag begins', () => {
  const HOLD = 'data-held-src="//example.com/a.png"';
  const IMG = '<img src="//example.com/a.png">';
  const TRAP = '<p title="><pre onfocus=x autofocus tabindex=0 x">t</p>';
  const TABLE = '<p title="><table onfocus=x autofocus tabindex=0 x">t</p>';
  // Comments, in every way to begin and to end one. What follows is read as usual.
  for (const lead of ['<!-- <b a=" -->', '<!-- <img alt=" --!>', '<!-->', '<!--->', '<!---->', '<!--<!-->', '<!-- > -- > ->" -->', '<!x <b a=" >', '<!DOCTYPE a " >', '<![CDATA[ <b a=" >', '<?x <b a=" >', '</ <b a=" >', '</>', '</3 " >', '< b a=" ']) {
    assert.equal(inside(`${lead}${TRAP}${TABLE}`), `${lead}${TRAP}${TABLE}`, lead);
    assert.equal(inside(`${lead}${IMG}`), `${lead}<img ${HOLD}>`, lead);
    assert.equal(inside(`${lead}<pre>a</pre>`), `${lead}<pre role=group aria-label=Code tabindex=0 >a</pre>`, lead);
  }
  // What a comment holds is not touched, and one without an end holds the rest.
  for (const text of [`<!-- ${IMG}<pre><table> -->x`, `<!-- ${IMG}<pre>`, `<!--- > ${IMG}`, `<?x ${IMG.slice(0, -1)}`]) assert.equal(inside(text), text);
  // Only the space of HTML ends a name or a value.
  assert.equal(inside(`<b a=x\u00a0c=">${IMG}`), `<b a=x\u00a0c="><img ${HOLD}>`);
  assert.equal(inside(`<b a\u000b=">" ${IMG.slice(5)}`), `<b a\u000b=">" ${HOLD}>`);
  // Where text and markup can't be told apart, nothing is added any more and all that fetches is held.
  for (const kind of ['svg', 'math', 'select', 'textarea', 'title', 'style', 'script', 'xmp', 'iframe', 'noembed', 'noframes', 'noscript', 'plaintext', 'TEXTAREA']) {
    const text = `<${kind} x><b a=" </${kind}>${TRAP}${TABLE}`;
    assert.equal(inside(text), text, kind);
    assert.equal(inside(`${IMG}${text}${IMG}<img/SRC=a.png><img alt="x"src="b.png">`), `<img ${HOLD}>${text}<img ${HOLD}><img/data-held-SRC=a.png><img alt="x"data-held-src="b.png">`, kind);
    assert.match(inside(`<${kind} src=//example.com/a>`), / data-held-src=/, 'its own address too');
    assert.equal(inside(`</${kind}><pre>`), `</${kind}><pre role=group aria-label=Code tabindex=0 >`, 'an end alone changes nothing');
  }
  assert.equal(inside('<pre/title="a > b">c</pre>'), '<pre role=group aria-label=Code tabindex=0 /title="a > b">c</pre>', 'what is added does not run into what follows');
  for (const html of LOOKALIKES) assert.doesNotMatch(inside(html), /<(?:pre|table|div)[^>]* tabindex=0 ? ?onfocus|\ssrc="/, html);
  const list = `<img srcset="${'a.png (, 1x),'.repeat(50_000)}${','.repeat(50_000)}${'('.repeat(50_000)}">`;
  const many = '<!-- <b a=" -->'.repeat(50_000) + '<!--'.repeat(50_000);
  const start = performance.now();
  assert.equal(inside(many), many);
  assert.equal(inside(list), list);
  assert.ok(performance.now() - start < 2_000, 'thousands of comments take no time');
});

const picture = (options: Partial<OutsidePictureOptions> = {}) => pictureHtml({ address: 'https://example.com/a.png?x=1&y=2', description: 'Chart', ...options });
const name = (html: string) => /<button[^>]* aria-label="([^"]*)"/.exec(html)?.[1] ?? /data-part="label">([^<]*)</.exec(html)![1];

test('Picture from another website: its button names the picture and the website, in every place and state', () => {
  assert.equal(name(picture({ place: 'box' })), 'Load picture: Chart from example.com');
  assert.match(picture({ place: 'box' }), /data-part="label">Load picture</);
  assert.match(picture({ place: 'box' }), /dir="auto">Chart<\/span><span data-part="site">From example\.com</);
  assert.equal(name(picture()), 'Load picture: Chart from example.com');
  assert.equal(name(picture({ named: true })), 'Load picture from example.com');
  for (const odd of ODD.slice(0, 5)) {
    assert.equal(name(picture({ description: odd })), 'Load picture from example.com');
    assert.match(picture({ description: odd, place: 'box' }), /data-part="name" dir="auto">Picture</);
  }
  assert.equal(name(picture({ state: 'failed' })), 'Try again: Chart from example.com');
  assert.equal(name(picture({ state: 'failed', description: null, place: 'box' })), 'Try again: picture from example.com');
  assert.match(picture({ state: 'failed' }), /role="status"><svg.*<span>Couldn&#x27;t load the picture</);
  assert.match(picture({ state: 'loading' }), /aria-busy="true".*Loading picture….*role="status">Loading picture…</);
  assert.doesNotMatch(picture({ state: 'loading' }), /aria-label/, 'the words shown are the name');
  assert.match(picture({ address: 'https://example.org@example.com/a.png' }), /from example\.com</, 'the website is the host that is asked');
  assert.doesNotMatch(picture({ description: '"><img src=x onerror=x>', title: '"><b>' }), /<img|<b>/);
  assert.doesNotMatch(picture(), /\s(?:src|on\w+)=/);
  for (const address of ['a.png', 'javascript:x', 'data:image/png;base64,x', '']) assert.throws(() => picture({ address }), /not the address/);
  assert.throws(() => picture({ state: 'gone' as never }), /unknown picture state/);
  assert.equal(outsideAddress('//example.com/a b'), 'https://example.com/a%20b');
});

test('Document: a placeholder a renderer wrote changes nothing after it, and hides nothing', () => {
  const ready = inside(AFTER);
  assert.equal(ready.replace(' role=group aria-label=Code tabindex=0 ', '').replace('<div data-part=table role=group aria-label=Table tabindex=0>', '').replace('</div>', ''), AFTER);
  for (const state of ['idle', 'loading', 'failed'] as const) {
    for (const place of ['box', 'line'] as const) {
      const lead = picture({ state, place });
      assert.equal(inside(lead + AFTER + lead + AFTER), lead + ready + lead + ready, `${state} ${place}`);
      for (const html of LOOKALIKES) assert.equal(inside(lead + html), lead + inside(html), html);
      assert.equal(inside(`${lead}<img src="//example.com/a.png">`), `${lead}<img data-held-src="//example.com/a.png">`);
      // Almost one of ours is none of ours.
      for (const odd of [lead.replace('<svg ', '<svg id="a" '), lead.replace('</svg>', '<style><b a="</svg>')]) {
        if (odd !== lead) assert.equal(inside(`${odd}<pre onfocus=x>`), `${odd}<pre onfocus=x>`);
      }
    }
  }
  // After a drawing of others only what can fetch changes: a name with `=`, however it is written.
  const after = (html: string) => inside(`<svg></svg>${html}`).slice('<svg></svg>'.length);
  assert.equal(after('<p>The src folder, <a href="/x/src/y">src</a>, poster/background</p>'), '<p>The src folder, <a href="/x/src/y">src</a>, poster/background</p>');
  for (const way of ['src=', 'src =', 'src\n=\n', 'src\t\f\r=', 'SRC=', 'Src =', 'srcset=', 'poster =', 'background=']) {
    for (const before of [' ', '\n', '/', ' alt="x"', " alt='x'"]) assert.equal(after(`<img${before}${way}"//example.com/a.png">`), `<img${before}data-held-${way}"//example.com/a.png">`, before + way);
  }
});

const code = (value: unknown, options = {}) => codeBlockHtml({ code: value as string, ...options });
const shown = (html: string) => textInMarkup(/<code>(.*)<\/code>/s.exec(html)![1]);

test('Code block: shown and copied to the letter; numbers are not part of the text', () => {
  const value = '  a\r\n\r\n\tb < c && "d"\n';
  assert.equal(shown(code(value)), '  a\n\n\tb &lt; c &amp;&amp; &quot;d&quot;');
  assert.ok(code(value).includes('data-copy="  a\r\n\r\n\tb &lt; c &amp;&amp; &quot;d&quot;\n"'));
  assert.equal(code(value).match(/data-part="line"/g)?.length, 3, 'the end of the last line is no line');
  assert.match(code('a\nb'), /data-numbers/);
  assert.doesNotMatch(code('a'), /data-numbers/);
  assert.match(code('a', { numbers: true }), /data-numbers/);
  for (const [count, digits] of [[9, 1], [99, 2], [100, 3], [1000, 4]]) assert.match(code('a\n'.repeat(count)), new RegExp(`style="--_digits:${digits}"`));
  assert.match(code('a', { name: 'x/a.ts' }), /class="dodd-copy-hidden" data-part="label">Copy x\/a\.ts<\/span><span data-part="words" aria-hidden="true">Copy<.*<pre [^>]*role="group" aria-label="x\/a\.ts"/s);
  assert.match(code('a', { name: ' ' }), /dir="ltr">Code<.*Copy code</s);
});

test('Code block: empty and unread are not the same, and neither can be copied', () => {
  assert.match(code(''), /This file is empty/);
  for (const odd of ODD) assert.match(code(odd), /could not be read/);
  for (const none of ['', null]) assert.doesNotMatch(code(none), /<button|<pre/);
  assert.equal(render(createElement(CodeBlock, { code: null })), code(null));
  assert.ok(render(createElement(Document, { html: asCleanHtml('<p>x</p>') })).startsWith('<article'));
});

console.log(`${passed} tests passed`);
