// Self-test of the Properties line, the Property chip, the Decision bar and the Applied confirmation: their markup, and what missing or broken data says.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { decisionExamples } from './examples/decisions.tsx';
import { PropertiesLine, PropertyChip, PROPERTY_STATES, type PropertyChipProps } from './index.ts';
import { textInMarkup } from './markup-text.ts';

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
};
const ODD = [null, undefined, NaN, {}, true, [], ' '] as never[];

test('examples: each one renders, and no name is used twice', () => {
  for (const e of decisionExamples) assert.ok(render(e.node), `${e.component} · ${e.name}`);
  const names = decisionExamples.map((e) => `${e.component} ${e.name}`);
  assert.equal(new Set(names).size, names.length);
});

const OPTIONS = [{ value: 'draft', label: 'Draft' }, { value: 'active', label: 'Active', kind: 'active' as const }, { value: 'hold', label: 'On hold' }];
const chip = (props: Partial<PropertyChipProps> = {}) => render(createElement(PropertyChip, { label: 'Status', value: 'active', options: OPTIONS, onChoose: () => {}, ...props }));

test('Property chip: read-only unless the host takes the choice; then a named button with the word and a chevron', () => {
  const fixed = chip({ onChoose: undefined });
  assert.ok(!/<button|role="combobox"|chevron/.test(fixed), fixed);
  assert.equal(textInMarkup(fixed), 'Status: Active');
  const open = chip();
  assert.match(open, /<button role="combobox" aria-haspopup="listbox" aria-expanded="false" type="button" class="dodd-focus" data-part="control" aria-label="Status">/);
  assert.match(open, /data-kind="active"/);
  assert.equal(textInMarkup(open), 'Active');
});

test('Property chip: a value nobody knows is shown as it is, a missing one is "–", and odd data does not throw', () => {
  assert.equal(textInMarkup(chip({ value: 'paused' })), 'paused');
  assert.equal(textInMarkup(chip({ value: 3, options: [] })), '3');
  assert.equal(textInMarkup(chip({ value: 'active', text: '24 Dec' })), '24 Dec');
  for (const odd of ODD) {
    assert.equal(textInMarkup(chip({ value: odd })), '–');
    assert.equal(textInMarkup(chip({ text: odd })), 'Active');
    assert.match(chip({ label: odd }), /aria-label="Unnamed property"/);
  }
});

test('Property chip: while saving the new word, after a failure the old one with the reason', () => {
  const saving = chip({ state: 'saving', next: 'hold' });
  assert.match(saving, /aria-busy="true" aria-disabled="true"/);
  assert.ok(textInMarkup(saving).startsWith('On hold') && !saving.includes('data-kind="active"'));
  const failed = chip({ state: 'failed', next: 'hold', message: 'The file is locked', onRetry: () => {} });
  assert.ok(failed.includes('role="alert"') && !failed.includes('aria-busy'));
  assert.equal(textInMarkup(failed), 'ActiveError: The file is lockedRetryRetrying…');
  assert.equal(textInMarkup(chip({ state: 'failed', message: ' ' })), 'ActiveError: Could not save this change');
  assert.equal(textInMarkup(chip({ state: 'changed' })), 'ActiveWarning: Changed elsewhere: now Active');
  assert.throws(() => chip({ state: 'busy' as never }), /unknown state busy/);
  assert.deepEqual(PROPERTY_STATES, ['idle', 'saving', 'failed', 'changed']);
});

test('Properties line: a named group', () => {
  assert.match(render(createElement(PropertiesLine, { children: 'x' })), /^<div role="group" aria-label="Properties" tabindex="-1" class="dodd-properties dodd-focus">x<\/div>$/);
});

test('styles: each rule names the way to its own part', () => {
  for (const name of ['properties/properties']) {
    const css = readFileSync(new URL(`./${name}.css`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.deepEqual(css.match(/[\w)\]*]\s+[\w.-]*\[data-part[^{,]*/g), null, name);
  }
});

console.log(`${passed} tests passed`);
