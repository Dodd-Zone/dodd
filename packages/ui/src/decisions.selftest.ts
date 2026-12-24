// Self-test of the Properties line, the Property chip, the Decision bar and the Applied confirmation: their markup, and what missing or broken data says.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { decisionExamples } from './examples/decisions.tsx';
import { AppliedConfirmation, DecisionBar, DECISION_STATES, NOTHING_TYPED, PropertiesLine, PropertyChip, PROPERTY_STATES, type AppliedConfirmationProps, type DecisionBarProps, type DecisionChoice, type PropertyChipProps } from './index.ts';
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

const OPTIONS = [{ value: 'draft', label: 'Draft' }, { value: 'active', label: 'Active', status: 'active' as const }, { value: 'hold', label: 'On hold' }];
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

const LESSON: DecisionChoice[] = [{ id: 'approve', label: 'Approve', effect: 'Delivered to every session', tone: 'primary', needs: ['read'] }, { id: 'decline', label: 'Decline', effect: 'It is dropped' }];
const bar = (props: Partial<DecisionBarProps> = {}) => render(createElement(DecisionBar, { choices: LESSON, checks: [{ id: 'read', label: 'I read it' }], onDecide: () => {}, ...props }));

test('Decision bar: each choice says what it does and what it still needs', () => {
  const html = bar();
  assert.match(html, /^<div role="group" aria-label="Decision" tabindex="-1" data-state="open" class="dodd-decision dodd-focus">/);
  assert.equal((html.match(/aria-describedby="[^"]+-approve [^"]+"/g) ?? []).length, 1, 'the effect and the reason describe the button');
  assert.ok(html.includes('First tick “I read it”') && html.includes('Delivered to every session') && html.includes('It is dropped'));
  assert.equal((html.match(/aria-disabled="true"/g) ?? []).length, 1, 'Decline needs nothing');
  assert.match(bar({ choices: [{ ...LESSON[0], blocked: 'Needs core 0.66' }] }), /data-part="reason" data-blocked="true"><svg.*<\/svg>Needs core 0\.66</);
  assert.ok(!html.includes('data-blocked'), 'a tick can be made here');
  assert.ok(bar({ choices: [{ ...LESSON[1], needsNote: true }], note: { label: 'Why' } }).includes('First fill in “Why”'));
  assert.throws(() => bar({ choices: [{ ...LESSON[0], needs: ['seen'] }] }), /approve needs seen, which is not one of the checks/);
});

test('Decision bar: what the host kept stands in its fields, and counts as typed', () => {
  const choices = [{ ...LESSON[1], needsNote: true }, { id: 'other', label: 'Answer', effect: 'Sends it', field: { label: 'Your answer' } }], note = { label: 'Why' };
  const empty = bar({ choices, note, typed: NOTHING_TYPED }), kept = bar({ choices, note, typed: { note: 'Built already.', texts: { other: 'Port 4300' } } });
  assert.ok(empty.includes('First fill in “Why”') && !empty.includes('Port 4300'));
  assert.ok(!kept.includes('First fill in') && kept.includes('>Built already.</textarea>') && kept.includes('>Port 4300</textarea>'), kept);
});

test('Decision bar: choices are offered only while nothing is decided', () => {
  const offered = DECISION_STATES.filter((state) => bar({ state }).includes('data-part="choices"'));
  assert.deepEqual(offered, ['open', 'failed']);
  assert.equal(textInMarkup(bar({ state: 'busy', revisionLabel: 'r4' })), 'Applying decision…r4');
  assert.equal(textInMarkup(bar({ state: 'applied', message: 'Now delivered', after: { waiting: 2, onNext: () => {} } })), 'Now deliveredNext · 2 waiting');
  assert.equal(textInMarkup(bar({ state: 'already' })), 'Already applied. Nothing was written again');
  assert.equal(textInMarkup(bar({ state: 'uncertain', onCheck: () => {} })), 'No answer came, so it is not known whether this was appliedCheck again');
  assert.ok(bar({ state: 'failed', message: ' ' }).includes('Could not apply this decision'));
  assert.ok(!bar({ state: 'failed' }).includes('Try “'), 'nothing was decided here yet');
  assert.ok(textInMarkup(bar({ state: 'failed', message: 'The list is damaged', details: 'EACCES /made/up' })).includes('Error: The list is damagedDetailsWhat was reportedEACCES /made/up'), 'the exact words stand in a fold');
  assert.ok(!bar({ state: 'failed', message: 'x', details: ' ' }).includes('Details'));
  assert.throws(() => bar({ state: 'done' as never }), /unknown state done/);
});

test('Decision bar: odd data does not throw, and no choice is without words', () => {
  for (const odd of ODD) {
    const html = bar({ choices: [{ id: 'x', label: odd, effect: odd, blocked: odd }], checks: undefined, message: odd, revisionLabel: odd });
    assert.ok(html.includes('Unnamed choice') && html.includes('What this does is not known'));
    assert.ok(textInMarkup(bar({ state: 'applied', message: odd })).length > 3);
  }
});

const applied = (props: Partial<AppliedConfirmationProps> = {}) => render(createElement(AppliedConfirmation, { text: 'Saved', ...props }));
test('Applied confirmation: its place for words is there before the words; a queue that could not be counted is not clear', () => {
  assert.equal(applied({ text: null }), '<div class="dodd-applied" data-state="none"><div data-part="words" role="status"></div></div>');
  assert.equal(textInMarkup(applied({ text: null, waiting: 0, action: 'Back' })), '');
  assert.equal(textInMarkup(applied({ waiting: 0, action: 'Back' })), 'SavedQueue clear · nothing waits for youBack');
  assert.equal(textInMarkup(applied({ waiting: 2, onNext: () => {}, nextLabel: 'Next · 2 left to close' })), 'SavedNext · 2 left to close');
  for (const waiting of [null, NaN, -1, {}, undefined] as never[]) assert.equal(textInMarkup(applied({ waiting, onNext: () => {} })), 'Saved');
  assert.match(applied({ text: '', already: true }), /data-state="already"/);
  assert.equal(textInMarkup(applied({ waiting: 2, onNext: () => {}, action: 'Back' })), 'SavedNext · 2 waiting');
  assert.equal(textInMarkup(applied({ already: true, waiting: 2, onNext: () => {}, action: 'See it' })), 'SavedNext · 2 waitingSee it');
});

test('styles: each rule names the way to its own part', () => {
  for (const name of ['properties/properties', 'decision-bar/decision-bar', 'applied-confirmation/applied-confirmation']) {
    const css = readFileSync(new URL(`./${name}.css`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.deepEqual(css.match(/[\w)\]*]\s+[\w.-]*\[data-part[^{,]*/g), null, name);
  }
});

console.log(`${passed} tests passed`);
