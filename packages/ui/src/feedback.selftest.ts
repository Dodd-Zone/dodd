// Self-test of the feedback and form components: what each state says, and what missing or broken data says.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { feedbackExamples } from './examples/feedback.tsx';
import { NOW, ZONE } from './examples/status.tsx';
import {
  ALERT_TONES, FormRow, FormSection, freshnessHtml, InlineAlert, inlineAlertHtml, SaveBar, SAVE_STATES, Toasts,
  type FreshnessOptions, type InlineAlertOptions, type SaveBarProps, type ToastItem,
} from './index.ts';
import { minutesSince } from './time/words.ts';

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
};
const ODD = [null, undefined, NaN, {}, true, 'soon', 5, -1] as never[];
const words = (html: string) => html.replace(/<svg.*?<\/svg>/g, '').replace(/<[^>]*>/g, '|').replace(/\|+/g, '|').replace(/^\||\|$/g, '');
const nothing = () => {};

test('examples: every plain form is byte for byte the React output, and no name is used twice', () => {
  for (const e of feedbackExamples) {
    const html = render(e.node);
    if (e.html !== undefined) assert.equal(e.html, html, `${e.component} · ${e.name}`);
  }
  assert.deepEqual([...new Set(feedbackExamples.filter((e) => e.html).map((e) => e.component))], ['Inline alert', 'Freshness line']);
  const names = feedbackExamples.map((e) => `${e.component} ${e.name}`);
  assert.equal(new Set(names).size, names.length);
});

const toasts = (...all: Partial<ToastItem>[]) => render(createElement(Toasts, { toasts: all.map((t, id) => ({ id, text: 'Saved', ...t })), onDismiss: nothing }));

test('Toast: each stands in one live region, which is there before any toast', () => {
  assert.match(toasts(), /^<div role="region" tabindex="-1" aria-label="Messages" class="dodd-toasts"><div data-part="list" role="status" aria-atomic="false"><\/div><div data-part="list" role="alert" aria-atomic="false"><\/div><\/div>$/);
  const html = toasts({ text: 'Copied' }, { text: 'Lost', tone: 'error' });
  assert.match(html, /role="status"[^>]*>(?:(?!role=).)*Copied(?:(?!role=).)*<\/div><div data-part="list" role="alert"[^>]*>(?:(?!role=).)*Lost/);
  assert.equal(html.match(/Copied/g)?.length, 1);
  assert.equal(words(html), 'Copied|Error: |Lost|Dismiss');
});

test('Toast: only an error has a button to close it; blank text and an unknown tone', () => {
  assert.equal(words(toasts({ action: { label: 'Undo', onSelect: nothing } })), 'Saved|Undo');
  assert.equal(words(toasts({ text: ' ' }, { text: ' ', tone: 'error', action: { label: ' ', onSelect: nothing } })), 'Done|Error: |Something went wrong|Action|Dismiss');
  for (const odd of ODD) assert.ok(toasts({ text: odd }));
  assert.throws(() => toasts({ tone: 'purple' as never }), /unknown toast tone: purple/);
});

const alert = (options: Partial<InlineAlertOptions> = {}) => inlineAlertHtml({ tone: 'error', text: 'Broken', ...options });

test('Inline alert: every tone says what it is, and only its words are announced', () => {
  assert.deepEqual(ALERT_TONES.map((tone) => words(alert({ tone, sources: [{ name: 'a' }] })).split('|')[0]), ['Note: ', 'Warning: ', 'Error: ', 'Incomplete: ']);
  assert.deepEqual(ALERT_TONES.map((tone) => / role="(status|alert)"/.exec(alert({ tone }))?.[1]), [undefined, 'status', 'alert', 'status']);
  assert.match(render(createElement(InlineAlert, { tone: 'error', text: 'Broken', onRetry: nothing })), /role="alert"><span data-part="spoken">Error: <\/span><span dir="auto">Broken<\/span><\/div><\/div><div data-part="action">.*Retry/);
  assert.throws(() => alert({ tone: 'fatal' as never }), /unknown alert tone: fatal/);
  assert.throws(() => render(createElement(InlineAlert, { tone: 'constructor' as never, text: 'x' })), /unknown alert tone/);
});

test('Inline alert: a partial read names what is missing, or says that it is not known', () => {
  assert.equal(words(alert({ tone: 'partial', sources: [{ name: 'a.json', reason: 'timed out' }, { name: ' ' }] })), 'Incomplete: |Broken|Details|2 sources|a.json|timed out|Unnamed source|could not be read');
  assert.ok(alert({ sources: [{ name: 'a' }] }).includes('>1 source<'));
  assert.ok(alert({ sources: [{ name: 'a' }, { name: 'b' }], sourceNoun: ['item', 'items'] }).includes('>2 items<'));
  assert.ok(render(createElement(InlineAlert, { tone: 'error', text: 'x', sources: [{ name: 'a' }], sourceNoun: ['item', 'items'] })).includes('>1 item<'));
  assert.equal(words(alert({ sources: [{ name: 'a', reason: 'b' }], sourceNoun: null })), 'Error: |Broken|Details|a|b');
  for (const sources of [undefined, null, []]) assert.equal(words(alert({ tone: 'partial', sources })), 'Incomplete: |Broken| · what is missing is not known');
  assert.equal(words(alert({ sources: null })), 'Error: |Broken');
  for (const odd of ODD) assert.ok(alert({ text: odd, sources: [{ name: odd, reason: odd }, null as never] }));
  assert.equal(words(alert({ text: ' ' })), 'Error: |Something went wrong');
});

test('Inline alert: without an action or a retry there is no empty place for one', () => {
  assert.ok(!alert({ action: ' ' }).includes('data-part="action"'));
  assert.ok(!render(createElement(InlineAlert, { tone: 'info', text: 'x', action: null })).includes('data-part="action"'));
});

const fresh = (options: Partial<FreshnessOptions> = {}) => freshnessHtml({ updatedAt: '2026-12-22T10:02:00Z', now: NOW, timeZone: ZONE, staleAfter: 30, exact: false, ...options });
const freshWords = (options: Partial<FreshnessOptions> = {}) => words(fresh(options)).replaceAll('|', '');

test('Freshness: the age of the last refresh that worked, seen from the now of the host', () => {
  assert.equal(freshWords(), 'Updated 3 min ago');
  assert.equal(freshWords({ now: '2026-12-22T10:31:59Z' }), 'Updated 29 min ago');
  assert.equal(freshWords({ now: '2026-12-22T10:32:00Z' }), 'Updated 30 min ago · stale');
  assert.equal(freshWords({ now: '2026-12-22T14:32:00Z', staleAfter: undefined }), 'Updated 4h ago');
  assert.equal(freshWords({ updatedAt: '2026-12-22T10:08:00Z' }), 'Updated just now', 'two clocks never quite agree');
  assert.match(fresh(), /^<span class="dodd-freshness" data-state="fresh"><span data-part="text">/);
  assert.match(fresh({ exact: undefined }), /<button type="button"[^>]*><time[^>]*>3 min ago<\/time><span data-part="exact"> \(22 Dec 2026, 14:02\)/);
});

test('Freshness: a refresh that is running does not hide that the data is old', () => {
  assert.equal(freshWords({ refreshing: true }), 'Refreshing…');
  assert.equal(freshWords({ refreshing: true, now: '2026-12-22T10:44:00Z' }), 'Refreshing… · updated 42 min ago · stale');
  assert.equal(freshWords({ refreshing: true, updatedAt: null }), 'Refreshing… · update time unknown');
});

test('Freshness: a time or a limit that can not be read is never called fresh', () => {
  for (const updatedAt of [null, undefined, 'soon', '2026-12-22', '2026-12-22T10:30:00Z', NaN]) assert.equal(freshWords({ updatedAt }), '?Update time unknown', String(updatedAt));
  assert.equal(freshWords({ timeZone: 'Mars/Base' }), '?Update time unknown');
  assert.equal(freshWords({ staleAfter: NaN }), 'Updated 3 min ago · stale');
  assert.deepEqual([minutesSince('2026-12-22T10:00:30Z', NOW), minutesSince(NOW, 'soon' as never)], [4, undefined]);
});

test('Form section: its title names the group and its note describes it', () => {
  const html = render(createElement(FormSection, { title: 'Identity', note: 'About', children: 'x' }));
  const id = /aria-labelledby="([^"]+)-title"/.exec(html)?.[1];
  assert.ok(id && html.includes(`<h2 id="${id}-title" data-part="title" dir="auto">Identity</h2>`) && html.includes(`aria-describedby="${id}-note"`) && html.includes(`<p id="${id}-note"`));
  assert.ok(render(createElement(FormSection, { title: 'T', level: 4, children: 'x' })).includes('<h4'));
  for (const title of [undefined, null, ' ']) assert.equal(render(createElement(FormSection, { title, children: 'x' })), '<div class="dodd-form-section">x</div>');
  assert.equal(render(createElement(FormRow, { children: 'x' })), '<div class="dodd-form-row">x</div>');
  assert.throws(() => render(createElement(FormSection, { title: 'T', level: 1 as never, children: 'x' })), /unknown heading level 1/);
});

const bar = (props: Partial<SaveBarProps> = {}) => render(createElement(SaveBar, { state: 'dirty', change: '1 change: name', onSave: nothing, onDiscard: nothing, onKeep: nothing, ...props }));

test('Save bar: what each state says and offers', () => {
  assert.deepEqual(SAVE_STATES.map((state) => words(bar({ state }))), [
    '', '1 change: name|Discard|Save', 'Saving…|1 change: name|Save', 'Saved', 'Changed elsewhere|1 change: name|Discard mine|Keep mine', 'Could not save changes|1 change: name|Discard|Retry',
    'This can&#x27;t be saved now|1 change: name|Discard',
  ]);
  assert.match(bar({ state: 'saving' }), /<button[^>]* aria-busy="true" aria-disabled="true"/);
  assert.equal(words(bar({ state: 'saved', savedAt: { value: NOW, now: NOW, timeZone: ZONE } })), 'Saved|Just now');
  assert.equal(words(bar({ state: 'saved', savedAt: { value: 'soon', now: NOW, timeZone: ZONE } })), 'Saved');
  assert.throws(() => bar({ state: 'busy' as never }), /unknown state busy/);
  assert.throws(() => bar({ layout: 'wide' as never }), /unknown layout wide/);
});

test('Save bar: missing words and handlers', () => {
  assert.equal(words(bar({ change: ' ', onDiscard: undefined, saveLabel: ' ' })), 'Unsaved changes|Save');
  assert.equal(words(bar({ state: 'conflict', change: null, onKeep: undefined })), 'Changed elsewhere|Discard mine', 'there is always a way out');
  assert.equal(words(bar({ state: 'conflict', onKeep: undefined, onDiscard: undefined })), 'Changed elsewhere|1 change: name');
  assert.equal(words(bar({ state: 'error', message: 'The file is locked' })).split('|')[0], 'The file is locked');
  for (const odd of ODD) assert.ok(bar({ state: 'error', change: odd, message: odd, saveLabel: odd }));
});

test('Save bar: the button submits only without onSave, and Discard never resets a form by itself', () => {
  const types = (html: string) => [...html.matchAll(/<button [^>]*?\btype="(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(types(bar()), ['button', 'button']);
  assert.match(bar({ onSave: undefined, form: 'settings' }), /<button [^>]*form="settings" type="submit"/);
  assert.deepEqual(types(bar({ state: 'conflict', onSave: undefined })), ['button', 'button']);
});

test('Save bar: only what became of saving is announced, not every change', () => {
  const status = (state: SaveBarProps['state']) => words(/<span data-part="status" role="status">(.*?)<\/span>(?=<span (?:id="[^"]*" )?data-part="(?:change|consequence)")/.exec(bar({ state }))![1]);
  assert.deepEqual(SAVE_STATES.map(status), ['', '', 'Saving…', 'Saved', 'Changed elsewhere', 'Could not save changes', 'This can&#x27;t be saved now']);
});

test('Save bar: Save says what it saves, and a consequence is announced', () => {
  const id = /<span id="([^"]+)" data-part="change"/.exec(bar())![1];
  assert.match(bar(), new RegExp(`<button [^>]*aria-describedby="${id}"[^>]*>(?:(?!<button).)*Save<`));
  assert.match(bar(), /<span data-part="consequence" role="status"><\/span>/);
  assert.match(bar({ warns: true }), /<span data-part="consequence" role="status"><span id="[^"]+" data-part="change" data-tone="attention" dir="auto">1 change: name</);
});

test('README: its form is the one the browser tests use, and every table is in one piece', () => {
  const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const form = read('./examples/save-form.tsx');
  assert.ok(read('../README.md').includes(form.slice(form.indexOf('export function')).trim()));
  assert.doesNotMatch(read('../README.md'), /^\|.*\|\n\n\|/m);
});

console.log(`${passed} tests passed`);
