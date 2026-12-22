// Self-test of the input components: names, help and errors wired by Field, states, and data that is blank or odd.
import assert from 'node:assert/strict';
import { createElement as h, type ComponentProps, type ReactElement } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { inputExamples } from './examples/inputs.tsx';
import { Checkbox, CheckboxGroup, ChoiceChips, Field, RadioGroup, SearchField, searchFieldHtml, Switch, Textarea, TextField, type SwitchProps } from './index.ts';
import { resultWords } from './search-field/tree.ts';

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
};
/** An attribute of the first tag that matches. */
const attr = (html: string, tag: RegExp, name: string): string | undefined => new RegExp(` ${name}="([^"]*)"`).exec(tag.exec(html)?.[0] ?? '')?.[1];
/** The text of the element with an id, without its tags. */
const byId = (html: string, id: string) => new RegExp(`<(\\w+) id="${id}"[^>]*>(.*?)</\\1>`).exec(html)?.[2].replace(/<[^>]*>/g, '');
const described = (html: string, tag: RegExp) => (attr(html, tag, 'aria-describedby') ?? '').split(' ').filter(Boolean).map((id) => byId(html, id));

type FieldOptions = Omit<ComponentProps<typeof Field>, 'children'>;
const inField = (options: FieldOptions, child: ReactElement) => render(h(Field, { ...options, children: child }));
const OPTIONS = [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }];

test('examples: every plain form is byte for byte the React output, React reports nothing, and no name is used twice', () => {
  const said: unknown[][] = [];
  const { error } = console;
  console.error = (...args) => { said.push(args); };
  try {
    for (const e of inputExamples) {
      const html = render(e.node);
      if (e.html !== undefined) assert.equal(e.html, html, `${e.component} · ${e.name}`);
    }
  } finally {
    console.error = error;
  }
  assert.deepEqual(said, []);
  assert.deepEqual(new Set(inputExamples.filter((e) => e.html).map((e) => e.component)), new Set(['Search field']));
  const names = inputExamples.map((e) => `${e.component} ${e.name}`);
  assert.equal(new Set(names).size, names.length);
});

test('Field: label, help and error are wired to every single input', () => {
  const controls: [ReactElement, RegExp][] = [
    [h(TextField), /<input[^>]*>/], [h(Textarea), /<textarea[^>]*>/], [h(SearchField), /<input[^>]*>/], [h(Switch), /<input[^>]*>/],
  ];
  for (const [control, tag] of controls) {
    const bare = inField({ label: 'Title' }, control);
    const id = attr(bare, tag, 'id');
    assert.ok(id && bare.includes(`for="${id}"`), 'the label points to the input');
    for (const name of ['aria-describedby', 'aria-invalid', 'aria-required', 'aria-label']) assert.equal(attr(bare, tag, name), undefined, name);
    const full = inField({ label: 'Title', help: 'Short', error: 'Too long', required: true }, control);
    assert.deepEqual(described(full, tag), ['Short', 'Too long'], 'help first, then the error');
    assert.deepEqual([attr(full, tag, 'aria-invalid'), attr(full, tag, 'aria-required')], ['true', 'true']);
    assert.equal(full.match(/role="alert"/g)?.length, 1, 'one place announces the error');
    assert.match(full, /Title<span data-part="required"> \(required\)<\/span>/);
  }
  const own = inField({ label: 'Title', help: 'Short', controlId: 'title' }, h(TextField, { 'aria-describedby': 'note', id: 'other' }));
  assert.match(own, /<label id="title-label" for="title"/);
  assert.equal(attr(own, /<input[^>]*>/, 'aria-describedby'), 'note title-help');
  assert.equal(attr(own, /<input[^>]*>/, 'id'), 'title', 'the id of the field wins, or the label would point nowhere');
});

test('Field: blank help and errors are not drawn, and a blank label still names the input', () => {
  for (const blank of ['', '  ', null, undefined, false]) {
    const html = inField({ label: blank, help: blank, error: blank }, h(TextField));
    assert.ok(!/data-part="(?:help|error)"|role="alert"|aria-invalid|aria-describedby/.test(html), JSON.stringify(blank));
    assert.match(html, />Unnamed field<\/label>/);
  }
});

test('Field: a group is named by its label, and an error reaches the group or its checkboxes', () => {
  for (const component of [RadioGroup, ChoiceChips]) {
    const html = inField({ label: 'Owner', help: 'Who', error: 'Choose one', required: true, group: true }, h(component, { options: OPTIONS }));
    const tag = /<div[^>]*role="radiogroup"[^>]*>/;
    assert.equal(byId(html, attr(html, tag, 'aria-labelledby')!), 'Owner (required)');
    assert.deepEqual(described(html, tag), ['Who', 'Choose one']);
    assert.deepEqual([attr(html, tag, 'aria-invalid'), attr(html, tag, 'aria-required')], ['true', 'true']);
    assert.ok(!html.includes(' for='), 'a group has no single input to point to');
  }
  const html = inField({ label: 'Attach', help: 'Any', error: 'Choose one', group: true }, h(CheckboxGroup, { children: h(Checkbox, { label: 'Log' }) }));
  const group = /<div[^>]*role="group"[^>]*>/;
  assert.equal(byId(html, attr(html, group, 'aria-labelledby')!), 'Attach');
  assert.ok(!/aria-(?:invalid|required)/.test(group.exec(html)![0]), 'a plain group may not carry them');
  assert.equal(attr(html, /<input[^>]*>/, 'aria-invalid'), 'true');
  assert.deepEqual(described(html, /<input[^>]*>/), ['Choose one']);
});

test('a control that nothing names, or in the wrong kind of Field, is refused', () => {
  for (const [name, node] of Object.entries({ TextField: h(TextField), Textarea: h(Textarea), SearchField: h(SearchField), Switch: h(Switch), RadioGroup: h(RadioGroup, { options: OPTIONS }), ChoiceChips: h(ChoiceChips, { options: OPTIONS }), CheckboxGroup: h(CheckboxGroup, { children: null }) })) {
    assert.throws(() => render(node), new RegExp(`${name}: needs a Field around it, or an aria-label`));
  }
  assert.throws(() => inField({ label: 'x' }, h(ChoiceChips, { options: OPTIONS })), /ChoiceChips: the Field around it needs `group`/);
  assert.throws(() => inField({ label: 'x', group: true }, h(TextField)), /TextField: a Field with `group`/);
  assert.throws(() => inField({ label: 'x' }, h(Checkbox, { label: 'x' })), /Checkbox: has its own label/);
});

test('Search field: names, result words, and one form for both hosts', () => {
  assert.deepEqual([0, 1, 12].map(resultWords), ['No results', '1 result', '12 results']);
  for (const bad of [undefined, null, NaN, -1, 1.5, Infinity, '12', {}]) assert.equal(resultWords(bad), '', String(bad));
  const html = searchFieldHtml({ label: 'Search tasks', name: 'q', value: '"loan" <b>' });
  assert.match(html, /<input type="search"[^>]* placeholder="Search tasks" aria-label="Search tasks" name="q" value="&quot;loan&quot; &lt;b&gt;"\/>/);
  assert.equal(html, render(h(SearchField, { label: 'Search tasks', name: 'q', defaultValue: '"loan" <b>' })));
  assert.match(searchFieldHtml({ label: ' ' }), /placeholder="Search" aria-label="Search"/);
  assert.match(html, /<button type="button"[^>]* aria-label="Clear search">/);
});

test('options from data: a blank label shows the value, and nothing in a value throws', () => {
  const labels = (options: { value: string; label: string }[]) => [...render(h(RadioGroup, { 'aria-label': 'x', options })).matchAll(/data-part="label"[^>]*>([^<]*)</g)].map((m) => m[1]);
  assert.deepEqual(labels([{ value: 'draft', label: ' ' }, { value: '', label: '' }, { value: 'x', label: undefined as never }, { value: null as never, label: null as never }, { value: 'x', label: 'constructor' }]), ['draft', 'Unnamed', 'x', 'Unnamed', 'constructor']);
  assert.match(render(h(Checkbox, { label: ' ' })), />Unnamed<\/span>/);
  assert.match(render(h(Switch, { label: '' })), /aria-label="Unnamed switch"/);
  assert.ok(!render(h(ChoiceChips, { 'aria-label': 'x', options: OPTIONS, value: 'gone' })).includes('checked'), 'an unknown value chooses nothing');
});

test('options: a name posts the value; without one the buttons are one group that belongs to no form', () => {
  const named = render(h(RadioGroup, { 'aria-label': 'x', name: 'owner', options: OPTIONS, defaultValue: 'b' }));
  assert.equal(named.match(/name="owner"/g)?.length, 2);
  assert.ok(!named.includes(' form='));
  const unnamed = render(h(RadioGroup, { 'aria-label': 'x', options: OPTIONS }));
  assert.equal(new Set([...unnamed.matchAll(/ name="([^"]+)"/g)].map((m) => m[1])).size, 1);
  assert.equal(unnamed.match(/ form="/g)?.length, 2);
});

const toggle = (props: SwitchProps) => render(h(Switch, { label: 'Nightly', ...props }));

test('Switch: idle, busy, failed and disabled, each with its words', () => {
  const input = /<input[^>]*>/;
  const idle = toggle({ defaultChecked: true });
  assert.match(idle, /data-state="idle".*role="switch"/);
  assert.equal(attr(idle, input, 'aria-label'), 'Nightly');
  assert.match(idle, /data-part="state" aria-hidden="true"/);
  assert.match(idle, /<span data-part="busy" role="status"><\/span>/, 'the live region is there before it is needed');
  const busy = toggle({ checked: false, busy: true, error: 'Could not turn on' });
  assert.match(busy, /data-state="busy".*role="status"><svg.*Saving…/);
  assert.equal(attr(busy, input, 'aria-disabled'), 'true');
  assert.ok(!busy.includes('role="alert"'), 'an old error is not shown while it saves');
  const failed = toggle({ checked: false, error: 'Could not turn on; reverted' });
  assert.match(failed, /data-state="error".*role="alert"/);
  assert.deepEqual(described(failed, input), ['Could not turn on; reverted']);
  const off = toggle({ disabledReason: 'Managed by workspace policy', busy: true });
  assert.match(off, /data-state="disabled"/);
  assert.deepEqual(described(off, input), ['Managed by workspace policy']);
  assert.ok(!off.includes(' disabled='), 'it keeps keyboard focus');
  assert.deepEqual(described(toggle({ disabledReason: ' ' }), input), ['Cannot be changed here'], 'a blank reason still disables it, and says something');
  assert.match(toggle({ error: ' ' }), /data-state="idle"/);
  const inside = inField({ label: 'Nightly', help: 'At 03:00' }, h(Switch, { error: 'Failed' }));
  assert.deepEqual(described(inside, input), ['At 03:00', 'Failed']);
});

console.log(`${passed} input tests passed`);
