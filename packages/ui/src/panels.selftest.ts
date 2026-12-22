// Self-test of the side panel, the record header, the local tabs and the section header: their parts, and what missing or broken data says.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { panelExamples } from './examples/panels.tsx';
import {
  LocalTabs, localTabsHtml, PANEL_FORMS, PANEL_STATES, PanelSection, RecordHeader, recordHeaderHtml, SectionHeader, sectionHeaderHtml, SidePanel, TabList, TabPanel,
  type RecordHeaderOptions, type RecordHeaderProps, type SectionHeaderOptions, type PanelForm, type PanelSectionProps, type SidePanelProps,
} from './index.ts';

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
};
const ODD = [null, undefined, NaN, {}, true, 'soon', 5, -1] as never[];
/** The same for a place that holds a text or an element: any other object there is a mistake of the host. */
const TEXTS = ODD.filter((odd) => typeof odd !== 'object');
const words = (html: string) => html.replace(/<svg.*?<\/svg>/g, '').replace(/<[^>]*>/g, '|').replace(/\|+/g, '|').replace(/^\||\|$/g, '');
const nothing = () => {};

test('examples: every plain form is byte for byte the React output, and no name is used twice', () => {
  for (const e of panelExamples) {
    const html = render(e.node);
    if (e.html !== undefined) assert.equal(e.html, html, `${e.component} · ${e.name}`);
  }
  assert.deepEqual([...new Set(panelExamples.filter((e) => e.html).map((e) => e.component))], ['Record header', 'Local tabs', 'Section header']);
  const names = panelExamples.map((e) => `${e.component} ${e.name}`);
  assert.equal(new Set(names).size, names.length);
});

const section = (options: Partial<SectionHeaderOptions> = {}) => sectionHeaderHtml({ title: 'Comments', ...options });

test('Section header: a count that could not be read is never 0, and stands outside the heading', () => {
  assert.equal(section({ count: 0 }), '<div class="dodd-section-header"><h3 data-part="title"><span data-part="name" dir="auto">Comments</span></h3><span data-part="count">0</span></div>');
  for (const count of [null, NaN, {}, true, ' '] as never[]) assert.equal(words(section({ count })), 'Comments|–');
  assert.equal(words(section({ title: ' ', action: '2 of 5' })), 'Untitled|2 of 5');
  for (const action of [undefined, null, ' ', '']) assert.ok(!section({ action }).includes('data-part="action"'));
  assert.ok(!render(createElement(SectionHeader, { title: 'x', action: false })).includes('data-part="action"'));
  for (const odd of ODD) assert.ok(section({ title: odd, href: odd }));
  for (const odd of TEXTS) assert.ok(section({ action: odd }));
});

test('Section header: the title is a link only to a safe address, at any level from 1 to 6', () => {
  assert.match(section({ href: '/work', level: 2 }), /<h2 data-part="title"><a data-part="name" dir="auto" class="dodd-focus" href="\/work">/);
  for (const href of ['javascript:alert(1)', '', null]) assert.ok(!section({ href }).includes('<a'));
  assert.throws(() => section({ level: 7 as never }), /unknown heading level: 7/);
});

const TABS = [{ id: 'summary', label: 'Summary' }, { id: 'compare files', label: 'Compare files', count: null }];
const tabs = (value?: string | null, list = TABS) => localTabsHtml({ id: 't', label: 'Views', value, tabs: list.map((t) => ({ ...t, content: `<b>${t.id}</b>` })) });

test('Local tabs: each tab names its panel and the panel its tab; one shows, also for a tab that is not there', () => {
  const html = tabs('compare files');
  assert.match(html, /role="tab" id="t-tab-1" aria-selected="true" aria-controls="t-panel-1" tabindex="0"/);
  assert.match(html, /role="tab" id="t-tab-0" aria-selected="false" aria-controls="t-panel-0" tabindex="-1"/);
  assert.match(html, /role="tabpanel" id="t-panel-0" aria-labelledby="t-tab-0" tabindex="0" hidden=""><b>summary<\/b><\/div>/);
  assert.match(html, /role="tabpanel" id="t-panel-1" aria-labelledby="t-tab-1" tabindex="0"><b>compare files<\/b><\/div>/);
  assert.equal(words(html), 'Summary|Compare files|–|summary|compare files');
  for (const value of [undefined, null, 'gone', '__proto__']) assert.match(tabs(value), /id="t-tab-0" aria-selected="true"/);
  assert.equal(tabs(null, []), '<div class="dodd-tab-list" role="tablist" aria-label="Views"></div>');
});

test('Local tabs: a mistake of the host is an error, a blank label is not', () => {
  assert.throws(() => tabs(null, [TABS[0], TABS[0]]), /two local tabs have the same id/);
  assert.throws(() => render(createElement(TabList, { label: 'x' })), /TabList needs LocalTabs around it/);
  assert.throws(() => render(createElement(LocalTabs, { tabs: TABS, children: createElement(TabPanel, { tab: 'gone' }) })), /no local tab has the id gone/);
  assert.equal(words(tabs(null, [{ id: 'evidence', label: ' ' }])), 'evidence|evidence');
});

const header = (options: Partial<RecordHeaderOptions> = {}) => recordHeaderHtml({ title: 'Payouts', ...options });
const reactHeader = (props: Partial<RecordHeaderProps> = {}) => render(createElement(RecordHeader, { title: 'Payouts', ...props }));

test('Record header: what is missing says so, what the record does not have leaves no empty place', () => {
  assert.equal(words(header({ recordKey: null, status: null, title: ' ', facts: [' ', null, 'P1'] })), '–|?|Unknown|P1|Untitled');
  assert.equal(header(), '<div class="dodd-record-header"><div data-part="frame"><div data-part="head"><h2 data-part="title"><span data-part="name" dir="auto">Payouts</span></h2></div></div></div>');
  assert.equal(header({ facts: [null], metrics: [], aside: ' ', details: null, tabs: undefined }), header());
  assert.equal(reactHeader({ facts: [false, null], metrics: [null, false], aside: false, details: null }), header());
  assert.equal(header({ hideTitle: true }), '<div class="dodd-record-header"><div data-part="frame"></div></div>');
  for (const odd of ODD) assert.ok(header({ title: odd, recordKey: odd }));
  for (const odd of TEXTS) assert.ok(header({ facts: [odd], metrics: [odd], aside: odd, details: odd, tabs: odd }));
  assert.throws(() => header({ level: 0 as never }), /unknown heading level: 0/);
});

test('Record header: the status may be a control of the host, in its place and as it is', () => {
  const button = createElement('button', null, 'Active');
  const place = '<span data-part="status"><button>Active</button></span>';
  assert.equal(reactHeader({ recordKey: 'ATLAS', status: button }), header({ recordKey: 'ATLAS', status: { tag: 'button', attrs: [], children: 'Active' } }));
  assert.ok(reactHeader({ status: button }).includes(place) && render(createElement(SidePanel, { record: 'a', title: 'x', status: button, onClose: nothing })).includes(place));
  assert.equal(reactHeader({ status: false }), header());
  assert.equal(reactHeader({ status: { kind: 'waiting', label: 'Paused' } }), header({ status: { kind: 'waiting', label: 'Paused' } }));
});

test('Record header: a title that can be edited is a button in the heading, and says why it was not saved', () => {
  const html = reactHeader({ onRename: nothing, renameError: 'The file is locked' });
  assert.match(html, /<h2 data-part="title"><span data-part="edit"><button type="button" class="dodd-focus" data-part="rename" aria-describedby="([^"]+)"><span data-part="name" dir="auto">Payouts<\/span><span data-part="pencil"><svg.*?<\/svg><\/span><\/button><span id="\1" hidden="">Edit the title<\/span><\/span><\/h2><p[^>]* role="alert"[^>]*>The file is locked<\/p>/);
  assert.ok(!reactHeader({ renameError: 'x' }).includes('role="alert"'), 'not without a way to edit it');
});

const panel = (props: Omit<Partial<SidePanelProps>, 'form'> & { form?: PanelForm } = {}, children: ReactNode = createElement(PanelSection, { title: 'Notes', children: 'text' })) => render(createElement(SidePanel, { record: 'a', title: 'Payouts', recordKey: 'ATLAS', onClose: nothing, children, ...props }));

test('Side panel: every state has the same frame, and says what it is', () => {
  const said = PANEL_STATES.map((state) => words(panel({ state, title: null, onRetry: nothing, footer: 'Decide' })).split('|').filter((w) => w !== 'ATLAS' && w !== 'Close panel').join('|'));
  assert.deepEqual(said, [
    'Untitled|Notes|text|Decide', 'Loading…|Loading the record', 'Not found|This record is not there any more. It may have been moved or deleted.',
    'Could not be read|Error: |Could not read this record; try again.|Retry|Retrying…',
  ]);
  for (const state of PANEL_STATES) {
    assert.match(panel({ state }), /^<div role="complementary" tabindex="-1" data-form="auto" data-state="\w+" aria-labelledby="([^"]+)" class="dodd-panel dodd-focus"><div data-part="header">.*<h2 data-part="title" id="\1" class="dodd-focus" tabindex="-1" aria-describedby="[^"]+">/);
    assert.ok(panel({ state, title: 'Known' }).includes('>Known<'), 'a title that is known is shown in every state');
  }
  assert.match(panel({ state: 'loading' }), /<div data-part="body" aria-busy="true">/);
  assert.throws(() => panel({ state: 'busy' as never }), /unknown panel state: busy/);
  assert.throws(() => panel({ form: 'wide' as never }), /unknown panel form: wide/);
});

test('Side panel: the same elements in every form; only the role and the scrim differ', () => {
  const same = (html: string) => html.replace(/^<div class="dodd-panel-scrim"><\/div>/, '').replace(/ role="(complementary|dialog|region)"/, '').replace(' aria-modal="true"', '').replace(/ data-form="\w+"/, '');
  for (const form of PANEL_FORMS) assert.equal(same(panel({ form, footer: 'x' })), same(panel({ footer: 'x' })), form);
  assert.deepEqual(PANEL_FORMS.map((form) => / role="(\w+)"/.exec(panel({ form }))?.[1]), ['complementary', 'complementary', 'dialog', 'region']);
});

test('Side panel: a title shown elsewhere still names it; no close, page or footer that is not there', () => {
  const html = panel({ hideTitle: true, onClose: undefined });
  assert.match(html, /^<div role="complementary" tabindex="-1" data-form="auto" data-state="ready" aria-label="Payouts" /);
  assert.ok(!words(html).includes('Payouts'));
  for (const footer of [undefined, null, false, '']) assert.ok(!panel({ footer }).includes('data-part="footer"'));
  for (const fullPage of [undefined, null, '', 'javascript:alert(1)']) assert.ok(!panel({ fullPage }).includes('Open full page'));
  assert.ok(!html.includes('Close panel') && panel({ fullPage: '/work/atlas' }).includes('href="/work/atlas"'));
});

test('Side panel: a title is described by its line only where there is one', () => {
  const none = { recordKey: undefined, status: undefined };
  for (const facts of [undefined, [], [null, '', false]]) assert.ok(!panel({ ...none, facts }).includes('aria-describedby'), JSON.stringify(facts));
  for (const some of [{ ...none, facts: [null, 'today'] }, { ...none, recordKey: null }, { ...none, status: 'Doing' }]) {
    const html = panel(some);
    const id = /aria-describedby="([^"]+)"/.exec(html)?.[1];
    assert.ok(id && html.includes(`<div data-part="line" id="${id}">`), html);
  }
});

test('Side panel: a section is named by its title', () => {
  assert.match(panel(), /<section aria-labelledby="([^"]+)" class="dodd-panel-section"><div class="dodd-section-header"><h3 data-part="title" id="\1">/);
});

test('Side panel: a section without a title has no header, and says no made-up name', () => {
  const section = (props: PanelSectionProps) => render(createElement(PanelSection, props));
  for (const title of [undefined, null, '', ' ']) assert.equal(section({ title, count: 2, children: 'On' }), '<section class="dodd-panel-section">On</section>');
  assert.equal(section({ label: 'Switch', children: 'On' }), '<section aria-label="Switch" class="dodd-panel-section">On</section>');
});

test('Side panel: its sections come right under its title', () => {
  const levels = (props: Parameters<typeof panel>[0]) => (panel(props).match(/<h\d/g) ?? []).join('');
  assert.deepEqual([levels({}), levels({ level: 1, form: 'page' }), levels({ hideTitle: true }), levels({ level: 6 })], ['<h2<h3', '<h1<h2', '<h2', '<h6<h6']);
  assert.ok(panel({ level: 1 }, createElement(PanelSection, { title: 'Notes', level: 4 })).includes('<h4'), 'the host may say another one');
});

test('styles: each rule names the way to its own part, so it never reaches a part of what the host puts inside', () => {
  // Path has a "head" too: as a grid it lost its ellipsis.
  for (const name of ['side-panel', 'record-header', 'section-header', 'local-tabs']) {
    const css = readFileSync(new URL(`./${name}/${name}.css`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.ok(css.includes("> [data-part='"), name);
    assert.deepEqual(css.match(/[\w)\]*]\s+[\w.-]*\[data-part[^{,]*/g), null, name);
  }
});

console.log(`${passed} tests passed`);
