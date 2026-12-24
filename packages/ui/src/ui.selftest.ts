// Hermetic self-test: tokens, contrast, focus, icons and status. Run with `pnpm --filter @dodd/ui selftest`.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { join, dirname, relative, sep } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { buildTokens, flatten } from '../scripts/build-tokens.mjs';
import { vendorIcons, parseSvg, renderIcons } from '../scripts/vendor-icons.mjs';
import { cssVariables, tokens, cssVar } from './tokens/tokens.ts';
import { Button, BUTTON_VARIANTS, copyButtonHtml, COPY_STATES, CopyButton, Icon, iconSvg, iconNodes, isIconName, isSafeHref, Path, pathHtml, shortenPath, strokeWidthFor, tablerVersion, STATUS_KINDS, STATUS_LABEL, Status, statusHtml, TextLink, textLinkHtml, TEXT_LINK_KINDS, type ButtonProps } from './index.ts';
import { actionExamples } from './examples/actions.tsx';
import { LinkButton, LINK_BUTTON_VARIANTS, linkButtonHtml, type LinkButtonProps } from './index.ts';
// The self-test of each component family, one line each. CI runs the script as one command, without a shell.
import './status.selftest.ts';
import './numbers.selftest.ts';
import './charts.selftest.ts';
import './inputs.selftest.ts';
import './selects.selftest.ts';
import './dates.selftest.ts';
import './paths.selftest.ts';
import './fields.selftest.ts';
import './schedule.selftest.ts';
import './rows.selftest.ts';
import './lists.selftest.ts';
import './board.selftest.ts';
import './feedback.selftest.ts';
import './panels.selftest.ts';
import './decisions.selftest.ts';
import './reading.selftest.ts';
import './compare.selftest.ts';
import './transcript.selftest.ts';
import './long-texts.selftest.ts';

const renderToStaticMarkup = (node: Parameters<typeof render>[0]) => render(node);
// React reports a wrong attribute or a missing key as a console error: here that is a failure.
console.error = (...args: unknown[]) => assert.fail(`console.error: ${args.map(String).join(' ')}`);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');
const packageRequire = createRequire(import.meta.url);
/** The file a user of the package gets for `@dodd/ui/<entry>`, from the package folder. Throws when there is none. */
const entry = (name: string) => relative(root, packageRequire.resolve(`@dodd/ui/${name}`)).split(sep).join('/');
let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
};

// The names in the design direction's D36 icon map, written out here on purpose:
// a name dropped from the subset must fail this test. Bare arrow icons are banned (owner, 2026-12-21).
const BANNED_ARROWS = ['arrow-up', 'arrow-down', 'arrow-up-right', 'arrow-left', 'maximize'];
const D36 = [
  'layout-dashboard', 'clipboard-search', 'folders', 'briefcase', 'books', 'activity', 'server', 'plus', 'search',
  'message-dots', 'copy', 'x', 'arrows-maximize', 'external-link', 'chevron-right', 'chevron-down', 'chevron-left',
  'trending-up', 'trending-down', 'sort-ascending', 'sort-descending', 'grip-vertical', 'filter', 'dots', 'calendar', 'settings', 'lock', 'user', 'robot-face', 'messages', 'clock-play', 'player-play', 'terminal',
  'git-compare', 'git-branch', 'package', 'refresh', 'inbox', 'arrow-bar-to-down', 'book', 'bulb', 'heartbeat', 'route',
  'target', 'checkbox', 'folder', 'reload', 'trash', 'restore', 'device-floppy', 'alert-triangle', 'world', 'file-export',
];

test('token files are in step with tokens.json', () => {
  assert.deepEqual(buildTokens({ check: true }), []);
  assert.deepEqual(vendorIcons({ check: true }), []);
});

test('token parity: tokens.css and the TS export hold the same values', () => {
  const block = read('src/tokens/tokens.css').match(/:root \{([^}]*)\}/)?.[1] ?? '';
  const css = Object.fromEntries([...block.matchAll(/^\s*(--[a-z0-9-]+):\s*(.+);$/gm)].map((m) => [m[1], m[2]]));
  assert.deepEqual(css, { ...cssVariables });
  const source = JSON.parse(read('src/tokens/tokens.json'));
  assert.deepEqual({ ...cssVariables }, flatten(source));
  assert.equal(cssVar('color-canvas'), 'var(--dodd-color-canvas)');
  assert.equal(tokens.color.canvas, '#05090A');
});

test('token values match Dodd Carbon v2', () => {
  assert.equal(cssVariables['--dodd-color-emerald'], '#42DDA0');
  assert.equal(cssVariables['--dodd-color-amber'], '#F3B15D');
  assert.equal(cssVariables['--dodd-color-coral'], '#FF7887');
  assert.equal(cssVariables['--dodd-color-text-muted'], '#869391');
  assert.equal(cssVariables['--dodd-type-page-title-size'], '20px');
  assert.equal(cssVariables['--dodd-radius-md'], '5px');
  // The owner's rule: corners are 3 to 5 px, so no corner token is larger.
  assert.deepEqual(Object.entries(cssVariables).filter(([name, value]) => name.startsWith('--dodd-radius-') && parseFloat(String(value)) > 5), []);
  assert.equal(cssVariables['--dodd-space-page'], '32px');
  assert.equal(cssVariables['--dodd-focus-color'], 'var(--dodd-color-emerald)');
  assert.ok(read('src/tokens/tokens.css').includes('prefers-reduced-motion'));
});

test('every D36 icon resolves to a drawing', () => {
  for (const name of D36) {
    assert.ok(isIconName(name), `${name} missing`);
    assert.ok(iconNodes[name].length > 0);
  }
  const subset = JSON.parse(read('scripts/icon-subset.json'));
  assert.deepEqual([...subset.d36].sort(), [...D36].sort());
  assert.equal(Object.keys(iconNodes).length, subset.d36.length + subset.extra.length);
});

test('no bare arrow icons: they are not in the subset, and the D36 names replace them', () => {
  const subset = JSON.parse(read('scripts/icon-subset.json'));
  for (const name of BANNED_ARROWS) {
    assert.ok(![...subset.d36, ...subset.extra].includes(name), `${name} is banned`);
    assert.ok(!isIconName(name), `${name} is still drawn`);
  }
  for (const name of ['arrows-maximize', 'external-link', 'chevron-left', 'trending-up', 'trending-down', 'sort-ascending', 'sort-descending', 'arrow-bar-to-down']) {
    assert.ok(isIconName(name), `${name} missing`);
  }
  assert.ok(!/\b(?:arrow-up|arrow-down|arrow-up-right|arrow-left|maximize)\b/.test(read('src/icons/data.generated.ts').replace(/"arrows-maximize"/g, '')));
});

test('arrow icons: only the allowed names, in the subset and in the generator', () => {
  const subset = JSON.parse(read('scripts/icon-subset.json'));
  const arrows = [...subset.d36, ...subset.extra].filter((n: string) => /\b(?:arrows?|maximize)\b/.test(n));
  assert.deepEqual(arrows.sort(), ['arrow-bar-to-down', 'arrows-maximize']);
  // The word counts anywhere in the name, not only at its start.
  for (const name of ['maximize', 'arrow', 'arrows', 'arrow-right', 'arrows-sort', 'circle-arrow-up', 'window-maximize', 'sort-arrows', 'arrow-bar-to-down-dashed']) {
    assert.throws(() => renderIcons({ names: [name], version: '1.0.0', svgFor: () => '' }), /has the word "(?:arrows?|maximize)", which is not allowed/, name);
  }
});

test('vendored icons: pinned version, licence kept, safe markup only', () => {
  const pinned = JSON.parse(read('package.json')).devDependencies['@tabler/icons'];
  assert.equal(tablerVersion, pinned);
  assert.match(read('vendor/tabler/LICENSE'), /MIT License[\s\S]*Permission is hereby granted/);
  assert.match(read('src/icons/data.generated.ts'), /vendor\/tabler\/LICENSE/);
  for (const name of Object.keys(iconNodes)) assert.ok(!/script|href|url\(|http|style|on[a-z]+=/i.test(iconSvg(name as never)), name);
  const root24 = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">';
  assert.throws(() => parseSvg('bad', `${root24}<script>alert(1)</script></svg>`), /unexpected markup/);
  assert.throws(() => parseSvg('bad', `${root24}<path d="M0 0" onload="x"/></svg>`), /not allowed/);
  assert.throws(() => parseSvg('bad', `${root24}<image href="x"/></svg>`), /unexpected markup/);
});

test('Icon: size, 1.5px stroke, currentColor, hidden unless labelled', () => {
  assert.equal(strokeWidthFor(16), '2.25');
  assert.equal(strokeWidthFor(20), '1.8');
  const a = renderToStaticMarkup(createElement(Icon, { name: 'search' }));
  assert.match(a, /^<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">/);
  const b = renderToStaticMarkup(createElement(Icon, { name: 'search', size: 20, label: 'Search' }));
  assert.match(b, /width="20"[^>]*stroke-width="1.8"[^>]*role="img" aria-label="Search"/);
  assert.ok(!b.includes('aria-hidden'));
});

test('the plain SVG string equals the React output for every icon', () => {
  for (const name of Object.keys(iconNodes)) {
    for (const size of [16, 20] as const) {
      assert.equal(iconSvg(name as never, { size }), renderToStaticMarkup(createElement(Icon, { name: name as never, size })), `${name}@${size}`);
    }
  }
  assert.equal(iconSvg('x', { label: 'Close "now"' }), renderToStaticMarkup(createElement(Icon, { name: 'x', label: 'Close "now"' })));
  assert.throws(() => iconSvg('nope' as never), /unknown icon/);
});

test('Status renders all eight kinds with an accessible name', () => {
  assert.equal(STATUS_KINDS.length, 8);
  for (const kind of STATUS_KINDS) {
    const html = renderToStaticMarkup(createElement(Status, { kind }));
    assert.match(html, new RegExp(`data-kind="${kind}"`));
    assert.match(html, new RegExp(`<span data-part="label">${STATUS_LABEL[kind]}</span>`));
    assert.match(html, /<span data-part="glyph" aria-hidden="true"><svg /);
    assert.ok(html.includes('<svg') && /stroke="currentColor"/.test(html));
    assert.ok(!/fill="(?!none|currentColor)/.test(html), 'no coloured fill');
    assert.equal(statusHtml(kind), html, `plain HTML equals React for ${kind}`);
  }
  assert.equal(new Set(STATUS_KINDS.map((k) => renderToStaticMarkup(createElement(Status, { kind: k })).match(/<svg.*<\/svg>/)![0])).size, 8);
  assert.match(renderToStaticMarkup(createElement(Status, { kind: 'late', label: 'Overdue <1d>' })), /Overdue &lt;1d&gt;/);
});

test('status.css colours every kind from tokens only', () => {
  const css = read('src/status/status.css');
  for (const kind of STATUS_KINDS) assert.ok(css.includes(`data-kind='${kind}'`), kind);
  assert.ok(!/#[0-9a-f]{3,8}\b/i.test(css), 'no literal colours');
  for (const m of css.matchAll(/var\((--dodd-[a-z0-9-]+)/g)) assert.ok(m[1] in cssVariables, `${m[1]} is not a token`);
});

// WCAG 2.x relative luminance and contrast ratio of two #RRGGBB colours.
const luminance = (hex: string) => {
  assert.match(hex, /^#[0-9a-f]{6}$/i, 'a contrast check needs #RRGGBB: any other form gives NaN, and NaN passes every "too low" test');
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const TEXT_COLOURS = ['text', 'text-secondary', 'text-muted', 'emerald', 'amber', 'coral', 'blue', 'violet'] as const;
const GROUNDS = ['canvas', 'sidebar', 'surface', 'raised', 'hover', 'selected'] as const;
const TINTS = ['emerald', 'amber', 'coral', 'blue', 'violet'] as const;
/** Every text colour under 4.5:1 on a ground or a tint, as "<text> on <surface>". */
const lowContrast = (colour: Record<string, string>) => {
  const surfaces = [...GROUNDS.map((bg) => [bg, colour[bg]]), ...TINTS.map((hue) => [`tint ${hue}`, tokens.color.tint[hue]])];
  return TEXT_COLOURS.flatMap((fg) => surfaces.filter(([, value]) => contrast(colour[fg], value) < 4.5).map(([name]) => `${fg} on ${name}`));
};

test('contrast: every text colour reads at 4.5:1 on every ground and every tint', () => {
  assert.equal(contrast('#000000', '#FFFFFF'), 21);
  for (const bad of ['#222', '#22222', '#22222222', '222222', 'rgb(2, 2, 2)', '']) assert.throws(() => contrast(bad, '#FFFFFF'), /needs #RRGGBB/, bad);
  const colour = tokens.color as unknown as Record<string, string>;
  // A new colour token has to be placed in one of these lists, so it cannot skip the check.
  assert.deepEqual(Object.keys(tokens.color).sort(), [...TEXT_COLOURS, ...GROUNDS, 'separator', 'on-emerald', 'emerald-hover', 'outline', 'tint'].sort());
  assert.deepEqual(Object.keys(tokens.color.tint), [...TINTS]);
  assert.deepEqual(lowContrast(colour), []);
  // The open row has it over all of it (D66), so its words need a little more.
  assert.deepEqual(TEXT_COLOURS.filter((fg) => contrast(colour[fg], tokens.color.tint.emerald) < 4.8), []);
  // The check does find low pairs: the dimmer grey that text-muted replaced was under on these.
  assert.deepEqual(lowContrast({ ...colour, 'text-muted': '#7D8A88' }), ['raised', 'selected', 'tint emerald', 'tint amber', 'tint blue'].map((name) => `text-muted on ${name}`));
  for (const fill of ['emerald', 'emerald-hover', 'amber', 'coral']) assert.ok(contrast(colour['on-emerald'], colour[fill]) >= 4.5, fill);
});

test('contrast: the control outline and the focus ring reach 3:1 on every ground', () => {
  for (const bg of GROUNDS) {
    for (const mark of ['outline', 'emerald'] as const) assert.ok(contrast(tokens.color[mark], tokens.color[bg]) >= 3, `${mark} on ${bg}`);
  }
});

// The CSS of everything that is drawn: status glyphs, marks with an icon, and the lines, dots and bars of the number components.
const GRAPHICS = ['status', 'owner-mark', 'working-now', 'risk-mark', 'metric', 'sparkline', 'progress', 'steps', 'run-dots', 'health-strip', 'flow-chart', 'toast', 'inline-alert', 'freshness', 'save-bar'];
/** The one drawn colour that may be fainter: the empty part of a bar, the dash between steps and the lines behind a chart. The number, or the order, says it in text. */
const DECORATIVE = 'separator';

test('contrast: every glyph, mark, line and bar reaches 3:1 on every ground and tint', () => {
  const colour = tokens.color as unknown as Record<string, string>;
  const surfaces: [string, string][] = [...GROUNDS.map((g): [string, string] => [g, colour[g]]), ...TINTS.map((t): [string, string] => [`tint ${t}`, tokens.color.tint[t]])];
  const low = (mark: string) => surfaces.filter(([, value]) => contrast(colour[mark], value) < 3).map(([name]) => `${mark} on ${name}`);
  for (const name of GRAPHICS) {
    const drawn = [...read(`src/${name}/${name}.css`).matchAll(/(?:color|background|border|stroke|--_tone):[^;]*?var\(--dodd-color-([a-z-]+)\)/g)].map((m) => m[1]);
    const marks = new Set(drawn.filter((c) => c !== DECORATIVE && !(GROUNDS as readonly string[]).includes(c)));
    assert.ok(marks.size > 0, `${name}: no colour found`);
    assert.deepEqual([...marks].flatMap(low), [], name);
  }
  assert.ok(low(DECORATIVE).length > 0, 'the check does find a faint line');
  // The done part of a bar, and each other state in it, also stands out from the empty part.
  for (const state of ['emerald', 'blue', 'amber', 'coral']) assert.ok(contrast(colour[state], colour[DECORATIVE]) >= 3, state);
});

test('focus ring on an emerald fill: inset it vanishes, so the README asks for an outside ring or on-emerald', () => {
  const { color } = tokens;
  assert.ok(contrast(color.emerald, color.emerald) < 3, 'an inset emerald ring cannot be seen on emerald');
  assert.ok(contrast(color['on-emerald'], color.emerald) >= 3);
  const line = read('README.md').split(/\r?\n\r?\n/).find((p) => p.includes('--dodd-focus-offset: -2px')) ?? '';
  assert.ok(/emerald-filled/.test(line) && line.includes('--dodd-focus-color: var(--dodd-color-on-emerald)'), 'the README names the exception');
});

test('hover is its own tint, subtler than selected', () => {
  const { color } = tokens;
  assert.ok(luminance(color.surface) < luminance(color.hover) && luminance(color.hover) < luminance(color.selected));
});

test('focus.css: one ring from the focus tokens, on keyboard focus only, kept in forced colours', () => {
  const css = read('src/focus/focus.css').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.equal(cssVariables['--dodd-focus-width'], '2px');
  assert.equal(cssVariables['--dodd-focus-offset'], '2px');
  assert.match(css, /\.dodd-focus:focus-visible \{\s*outline: var\(--dodd-focus-width\) solid var\(--dodd-focus-color\);\s*outline-offset: var\(--dodd-focus-offset\);\s*\}/);
  assert.match(css, /@media \(forced-colors: active\) \{\s*\.dodd-focus:focus-visible \{\s*outline-color: Highlight;/);
  // Nothing styles plain :focus, removes an outline or draws the ring as a shadow.
  assert.equal(css.match(/:focus(?!-visible)|outline:\s*(?:none|0)|box-shadow|#[0-9a-f]{3,8}\b/i), null);
  for (const m of css.matchAll(/var\((--dodd-[a-z0-9-]+)/g)) assert.ok(m[1] in cssVariables, `${m[1]} is not a token`);
  assert.equal(entry('focus.css'), 'src/focus/focus.css');
});

test('package entries: the listed ones keep their files, a new component needs no line, nothing internal is reachable', () => {
  const listed: Record<string, string | null> = JSON.parse(read('package.json')).exports;
  const names = Object.keys(listed).filter((name) => name !== '.' && !name.includes('*') && listed[name] !== null);
  for (const name of names) assert.equal(`./${entry(name.slice(2))}`, listed[name], name);
  // The patterns reach <name>/index.ts, <name>/html.ts and <name>/<name>.css. A file they reach that has no line
  // is only right in a component folder with an index.ts, and then under that component's name.
  const targets = new Set(Object.values(listed));
  const files = readdirSync(join(root, 'src'), { recursive: true, encoding: 'utf8' }).map((f) => f.split(sep).join('/'));
  for (const f of files) {
    const name = f.slice(0, f.lastIndexOf('/'));
    const as = f === `${name}/index.ts` ? name : f === `${name}/html.ts` ? `${name}/html` : f === `${name}/${name}.css` ? `${name}.css` : null;
    if (!name || !as || targets.has(`./src/${f}`) || listed[`./${as}`] === null) continue;
    assert.ok(!name.includes('/') && files.includes(`${name}/index.ts`), `${f} is reachable as @dodd/ui/${as}`);
    assert.equal(entry(as), `src/${f}`);
  }
  for (const name of ['use-press-guard', 'use-press-guard.ts', 'key/tree', 'key/tree.ts', 'time/words', 'examples', 'examples.css', 'examples/actions', 'src/key/tree.ts', 'package.json', 'scripts/build-tokens.mjs']) {
    if (listed[`./${name}`]) continue; // its own line makes it public on purpose
    assert.throws(() => entry(name), `@dodd/ui/${name} is reachable`);
  }
});

// The contract of the component list: tokens only, documented knobs, stable part names.
const COMPONENT_CSS: Record<string, string> = { tooltip: 'tooltip', button: 'button', 'text-link': 'link', copy: 'copy', path: 'path', menu: 'menu', confirm: 'confirm' };

// Status and labels.
Object.assign(COMPONENT_CSS, { status: 'status', 'count-badge': 'count-badge', key: 'key', tag: 'tag', 'owner-mark': 'owner-mark', 'working-now': 'working-now', 'risk-mark': 'risk-mark', time: 'time' });
// Numbers.
Object.assign(COMPONENT_CSS, { metric: 'metric', sparkline: 'sparkline', 'value-widget': 'value-widget', progress: 'progress', steps: 'steps' });
// Charts.
Object.assign(COMPONENT_CSS, { 'run-dots': 'run-dots', 'health-strip': 'health-strip', 'flow-chart': 'flow-chart' });

// Rows and lists.
Object.assign(COMPONENT_CSS, { row: 'row', disclosure: 'disclosure', toolbar: 'toolbar', 'show-more': 'show-more', 'empty-state': 'empty', skeleton: 'skeleton', board: 'board' });

// Feedback and forms.
Object.assign(COMPONENT_CSS, { toast: 'toast', 'inline-alert': 'alert', freshness: 'freshness', 'form-section': 'form-section', 'save-bar': 'save-bar' });

// Reading.
Object.assign(COMPONENT_CSS, { document: 'document', 'code-block': 'code', 'compare-files': 'compare', log: 'log', transcript: 'transcript' });

// Inputs.
Object.assign(COMPONENT_CSS, { field: 'field', 'text-field': 'input', 'search-field': 'search', choice: 'choice', 'choice-chips': 'chips', switch: 'switch', sheet: 'sheet', select: 'select', combobox: 'combobox' });
Object.assign(COMPONENT_CSS, { 'date-picker': 'date-picker', 'time-picker': 'time-picker', 'path-picker': 'path-picker' });
Object.assign(COMPONENT_CSS, { 'colour-field': 'colour-field', 'editable-collection': 'collection' });
Object.assign(COMPONENT_CSS, { 'schedule-editor': 'schedule' });
Object.assign(COMPONENT_CSS, { dialog: 'dialog' });

test('component CSS: colours from tokens only, every knob and part named in the file header', () => {
  for (const [name, knob] of Object.entries(COMPONENT_CSS)) {
    const css = read(`src/${name}/${name}.css`);
    const header = css.slice(0, css.indexOf('*/'));
    const rules = css.replace(/\/\*[\s\S]*?\*\//g, '');
    assert.equal(rules.match(/#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|color-mix)\(|box-shadow|gradient/i), null, `${name}: a colour, shadow or gradient outside the tokens`);
    for (const [, used] of rules.matchAll(/var\((--[a-z0-9_-]+)/g)) {
      if (used.startsWith('--_')) assert.ok(rules.includes(`${used}:`), `${name}: ${used} is never set`);
      else if (used.startsWith('--dodd-')) assert.ok(used in cssVariables, `${name}: ${used} is not a token`);
      else assert.ok(used.startsWith(`--${knob}-`) && header.includes(used), `${name}: knob ${used} is not documented`);
    }
    for (const [, part] of rules.matchAll(/data-part='([a-z-]+)'/g)) assert.ok(header.slice(header.indexOf('Parts:')).includes(part), `${name}: part ${part} is not documented`);
    assert.ok(!/outline:\s*(?:none|0)/.test(rules), `${name}: removes the focus ring`);
    assert.equal(entry(`${name}.css`), `src/${name}/${name}.css`);
  }
});

test('examples: every plain form is byte for byte the React output', () => {
  const plain = actionExamples.filter((e) => e.html !== undefined);
  for (const [component, least] of [['Text link', TEXT_LINK_KINDS.length], ['Copy button', COPY_STATES.length], ['Path', 10]] as const) {
    assert.ok(plain.filter((e) => e.component === component).length >= least, component);
  }
  for (const e of plain) assert.equal(e.html, renderToStaticMarkup(e.node), `${e.component} · ${e.name}`);
  for (const e of actionExamples) assert.ok(renderToStaticMarkup(e.node).length > 0, e.name);
  const names = actionExamples.map((e) => `${e.component} ${e.name}`);
  assert.equal(new Set(names).size, names.length, 'an example is named twice');
});

const button = (props: ButtonProps) => renderToStaticMarkup(createElement(Button, props));

test('Button: variants, contents, busy and disabled', () => {
  for (const variant of BUTTON_VARIANTS) assert.match(button({ variant, children: 'Go' }), new RegExp(`data-variant="${variant}" data-size="control" data-content="text" data-state="idle"`));
  assert.match(button({ children: 'Go' }), /data-variant="secondary"[^>]*><button type="button" class="dodd-focus" data-part="control">/);
  const iconOnly = button({ icon: 'x', label: ' Close ' });
  assert.match(iconOnly, /data-content="icon"/);
  assert.match(iconOnly, /<button[^>]* aria-label="Close"/);
  assert.match(iconOnly, /<span class="dodd-tip" data-part="tip" popover="manual" aria-hidden="true">Close<\/span>/);
  const busy = button({ children: 'Save', busy: true, busyLabel: 'Saving…' });
  assert.match(busy, /aria-busy="true" aria-disabled="true"/);
  // Both labels are in the button at all times (the width), one of them hidden.
  assert.match(busy, /<span data-part="content" aria-hidden="true">.*Save<.*<span data-part="busy"><svg.*Saving…/);
  assert.match(button({ children: 'Save', busyLabel: 'Saving…' }), /<span data-part="content"><span.*Save<.*<span data-part="busy" aria-hidden="true">/);
  assert.match(button({ children: 'Save', busy: true }), /<span data-part="content"><span data-part="label">Save/, 'without a busy label the label still names the button');
  const off = button({ children: 'Edit', disabledReason: 'Only your own tasks can be edited' });
  const id = /aria-describedby="([^"]+)"/.exec(off)?.[1];
  assert.ok(id && off.includes(`<span id="${id}" data-part="reason">Only your own tasks can be edited</span>`), 'the reason is visible text the button points to');
  assert.match(off, /aria-disabled="true"/);
  assert.match(button({ children: 'Go', className: 'wide', id: 'go', 'aria-describedby': 'note' }), /^<span class="dodd-button wide".*<button id="go" aria-describedby="note"/);
});

test('Button: an icon-only button without a name and a disabled one without a reason are refused', () => {
  // @ts-expect-error an icon-only button needs a label
  const nameless: ButtonProps = { icon: 'x' };
  // @ts-expect-error there is no plain `disabled`: a reason is required
  const silent: ButtonProps = { children: 'Go', disabled: true };
  assert.ok(silent);
  for (const props of [nameless, { icon: 'x', label: '  ' }, { icon: 'x', children: '  ' }, { label: 'Close' }, {}]) {
    assert.throws(() => button(props as ButtonProps), /needs an icon and a label/, JSON.stringify(props));
  }
  assert.throws(() => button({ children: 'Go', disabledReason: ' ' }), /needs a reason/);
  for (const wrong of ['Start night-reconcile', ' ', '']) assert.throws(() => button({ children: 'Run now', 'aria-label': wrong }), /aria-label .* must contain the visible text/, wrong);
  assert.match(button({ children: ['Run ', createElement('b', { key: 'b' }, 'now')], 'aria-label': 'run now, night-reconcile' }), /<button[^>]* aria-label="run now, night-reconcile"/);
  assert.ok(!button({ children: 'Run now', 'aria-label': 'Run now, atlas', busy: true, busyLabel: 'Starting…' }).includes('aria-label'), 'the words shown are the name');
  assert.throws(() => button({ children: 'Go', variant: 'danger' as never }), /unknown variant/);
});

test('Text link: icons, count, a new tab for external, and only safe addresses', () => {
  assert.equal(textLinkHtml({ href: '#a', label: 'A & B' }), '<a class="dodd-link dodd-focus" data-kind="inline" href="#a"><span data-part="label">A &amp; B</span></a>');
  assert.match(textLinkHtml({ href: 'https://x.test', label: 'X', kind: 'external' }), /target="_blank" rel="noopener noreferrer"><span data-part="label">X<\/span><svg[^>]*aria-label="[^"]*opens in a new tab/);
  assert.match(textLinkHtml({ href: '#u', label: 'Unread', kind: 'filter', count: 0 }), /Unread · <\/span><span data-part="count">0<\/span>/);
  assert.match(textLinkHtml({ href: '#u', label: 'Unread', kind: 'filter', current: true }), /aria-current="true"/);
  for (const other of [{ kind: 'filter', current: false }, { kind: 'more', current: true }] as const) assert.ok(!textLinkHtml({ href: '#u', label: 'Unread', ...other }).includes('aria-current'), other.kind);
  assert.match(textLinkHtml({ href: '#m', label: 'All', kind: 'more' }), /<svg[^>]*aria-hidden="true"/);
  // A blank label never leaves a link without a name, and a refused address promises no new tab.
  assert.match(textLinkHtml({ href: '/tasks', label: ' ' }), /data-part="label">\/tasks</);
  assert.match(textLinkHtml({ href: '', label: '' }), /data-part="label">No address</);
  assert.ok(!/target=|rel=|<svg|new tab/.test(textLinkHtml({ href: 'javascript:x', label: 'X', kind: 'external' })));
  assert.throws(() => textLinkHtml({ href: '#', label: 'x', kind: 'button' as never }), /unknown text link kind/);
  for (const good of ['/tasks?q=a:b', '#x', 'tasks/T-1', '?tab=a', 'https://x.test', 'HTTP://x.test', 'mailto:me@example.com']) assert.ok(isSafeHref(good), good);
  for (const bad of ['javascript:alert(1)', ' JavaScript:alert(1)', 'java\nscript:alert(1)', '\u0001javascript:x', 'data:text/html,x', 'vbscript:x', 'file:///etc', 'blob:x', '', ' ']) {
    assert.ok(!isSafeHref(bad), JSON.stringify(bad));
    assert.ok(!textLinkHtml({ href: bad, label: 'x' }).includes('href='), JSON.stringify(bad));
  }
  // A router link takes over inside the app only, and never gets a refused address.
  const Router = (props: object) => createElement('a', { 'data-router': 'yes', ...props });
  const as = (href: string, kind?: 'external') => renderToStaticMarkup(createElement(TextLink, { href, label: 'x', kind, as: Router }));
  assert.match(as('/tasks'), /data-router="yes"/);
  assert.ok(!as('https://x.test', 'external').includes('data-router') && !as('javascript:x').includes('data-router'));
});

test('Link button: a link with the parts of Button, the same in React and plain HTML, and only safe addresses', () => {
  const react = (props: LinkButtonProps) => renderToStaticMarkup(createElement(LinkButton, props));
  assert.equal(linkButtonHtml({ href: '#a', label: 'A & B' }), '<span class="dodd-button" data-variant="secondary" data-size="control" data-content="text" data-state="idle"><a class="dodd-focus" data-part="control" href="#a"><span data-part="content"><span data-part="label">A &amp; B</span></span></a></span>');
  for (const variant of LINK_BUTTON_VARIANTS) {
    for (const size of ['control', 'phone'] as const) {
      for (const more of [{}, { icon: 'plus' as const }, { external: true }, { name: 'Open Atlas', className: 'wide' }]) {
        const options = { href: '/atlas', label: 'Open', variant, size, ...more };
        assert.equal(react(options), linkButtonHtml(options), JSON.stringify(options));
      }
    }
  }
  const out = linkButtonHtml({ href: 'https://x.test', label: 'Open', name: 'Open the board', external: true });
  assert.match(out, /target="_blank" rel="noopener noreferrer" aria-label="Open the board, opens in a new tab">.*>Open<\/span><svg[^>]*aria-hidden="true"/);
  assert.match(linkButtonHtml({ href: 'https://x.test', label: 'X', external: true }), /aria-label="X, opens in a new tab"/);
  for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'java\u0001script:alert(1)']) {
    const options = { href: bad, label: 'Open', name: 'Open Atlas', external: true };
    for (const html of [linkButtonHtml(options), react(options)]) {
      assert.match(html, /data-state="disabled"><a class="dodd-focus" data-part="control"><span data-part="content"><span data-part="label">Open</, JSON.stringify(bad));
      assert.ok(!/href=|target=|rel=|<svg|aria-label/.test(html), html);
    }
  }
  assert.match(linkButtonHtml({ href: '/tasks', label: ' ', name: 'Tasks' }), /href="\/tasks"><span data-part="content"><span data-part="label">\/tasks</);
  for (const name of ['Show', ' ', '']) assert.throws(() => linkButtonHtml({ href: '#', label: 'Open', name }), /must contain the label/, name);
  assert.equal(linkButtonHtml({ href: '#', label: 'Open', name: null }), linkButtonHtml({ href: '#', label: 'Open' }));
  assert.match(linkButtonHtml({ href: '', label: 'Open', external: true }), /data-state="disabled"><a class="dodd-focus" data-part="control"><span/, 'a blank address leads nowhere');
  assert.throws(() => linkButtonHtml({ href: '#', label: 'x', variant: 'destructive' as never }), /unknown variant/);
  // Native props go to the link, and a router link takes over inside the app only.
  assert.match(react({ href: '#a', label: 'x', id: 'go', className: 'wide' }), /^<span class="dodd-button wide"[^>]*><a class="dodd-focus" data-part="control" href="#a" id="go">/);
  const Router = (props: object) => createElement('a', { 'data-router': 'yes', ...props });
  const as = (href: string, external?: boolean) => react({ href, label: 'x', external, as: Router });
  assert.match(as('/tasks'), /<a data-router="yes" class="dodd-focus" data-part="control" href="\/tasks">/);
  assert.ok(!as('https://x.test', true).includes('data-router') && !as('javascript:x').includes('data-router'));
});

test('Path: the end of a path, in its own separators', () => {
  const shown = (path: string) => { const { lead, head, tail } = shortenPath(path); return lead + head + tail; };
  const cases: Array<[path: string, shown: string]> = [
    // POSIX and home
    ['/srv/atlas/projects/orbit/project.yaml', '…/projects/orbit/project.yaml'],
    ['~/work/atlas/project.yaml', '…/work/atlas/project.yaml'],
    ['content/projects/atlas/project.yaml', '…/projects/atlas/project.yaml'],
    // Three parts or fewer are shown whole
    ['/etc/atlas/hosts', '/etc/atlas/hosts'], ['~/atlas/a.md', '~/atlas/a.md'], ['~', '~'], ['~/', '~/'], ['a.md', 'a.md'], ['atlas/', 'atlas/'],
    // Windows: a drive counts as a part, and either separator stays as written
    ['D:\\work\\atlas\\projects\\project.yaml', '…\\atlas\\projects\\project.yaml'],
    ['D:/work/atlas/projects/a.md', '…/atlas/projects/a.md'],
    ['D:\\work/atlas\\projects/a.md', '…/atlas\\projects/a.md'],
    ['D:\\atlas\\a.md', 'D:\\atlas\\a.md'],
    ['work\\atlas\\projects\\a.md', '…\\atlas\\projects\\a.md'],
    // A network share: server and share are parts
    ['\\\\studio\\shared\\atlas\\a.md', '…\\shared\\atlas\\a.md'], ['\\\\studio\\shared\\a.md', '\\\\studio\\shared\\a.md'], ['\\\\studio', '\\\\studio'],
    // A drive or the root alone
    ['D:', 'D:'], ['D:\\', 'D:\\'], ['/', '/'],
    // A trailing separator stays, and doubled ones are not extra parts
    ['/srv/atlas/projects/orbit/', '…/atlas/projects/orbit/'], ['D:\\a\\b\\c\\d\\', '…\\b\\c\\d\\'], ['/a//b//c/d', '…//b//c/d'], ['//a/b/c', '//a/b/c'],
    // Spaces, dots, and a backslash inside a POSIX name
    ['/srv/my work/week 51/final report.md', '…/my work/week 51/final report.md'], ['/srv/a/ b /c .md', '…/a/ b /c .md'], ['/srv/a/b/odd\\name', '…/a/b/odd\\name'],
  ];
  for (const [path, want] of cases) assert.equal(shown(path), want, path);
  assert.deepEqual(shortenPath('/srv/atlas/projects/orbit/project.yaml'), { lead: '…/projects/orbit/', head: '', tail: 'project.yaml' });
  // A long name comes in two pieces: the end always stays, and no character is split.
  assert.deepEqual(shortenPath('/a/b/c/2026-12-weekly-report-final.md'), { lead: '…/b/c/', head: '2026-12-weekly-repor', tail: 't-final.md' });
  const family = '👩‍👩‍👧';
  assert.deepEqual(shortenPath(`${family.repeat(16)}`), { lead: '', head: family.repeat(6), tail: family.repeat(10) });
  const long = `/srv/${'a'.repeat(200_000)}/${'/'.repeat(200_000)}b/c/d`;
  assert.equal(shown(long).length, 200_000 + '…/b/c/d'.length);
});

test('Path and Copy button: the full value is what is named, shown in the tooltip and copied', () => {
  const full = 'D:\\work & play\\atlas\\projects\\project.yaml';
  const html = pathHtml({ path: full });
  const escaped = full.replaceAll('&', '&amp;');
  assert.ok(html.includes(`data-copy="${escaped}"`) && html.includes(`<span data-part="full">${escaped}</span>`) && html.includes(`aria-hidden="true">${escaped}</span>`));
  assert.match(html, /<span data-part="text" aria-hidden="true">/);
  assert.match(html, /<span class="dodd-copy-hidden" data-part="live" role="status"><\/span>/);
  assert.match(pathHtml({ path: full, state: 'failed' }), /role="status">Copy failed</);
  assert.ok(!/<button|data-copy|role="status"/.test(pathHtml({ path: full, copy: false })), 'without copy there is nothing to press');
  assert.match(pathHtml({ path: full, missing: true }), /data-missing="true".*Missing/);
  for (const blank of ['', '  ']) {
    assert.equal(pathHtml({ path: blank, className: 'x' }), '<span class="dodd-path x"><span data-part="none">No path</span></span>');
    assert.equal(renderToStaticMarkup(createElement(Path, { path: blank })), pathHtml({ path: blank }));
  }
  assert.equal(renderToStaticMarkup(createElement(Path, { path: full, missing: true, className: 'x' })), pathHtml({ path: full, missing: true, className: 'x' }));
  assert.match(copyButtonHtml({ value: 'a "b"', label: 'Copy command' }), /data-copy="a &quot;b&quot;"><span class="dodd-copy-hidden" data-part="label">Copy command</);
  assert.throws(() => copyButtonHtml({ value: 'a', label: ' ' }), /needs a label/);
  assert.throws(() => copyButtonHtml({ value: 'a', state: 'done' as never }), /unknown copy state/);
  assert.equal(renderToStaticMarkup(createElement(CopyButton, { value: 'a' })), copyButtonHtml({ value: 'a' }));
  for (const [state, words] of [['copied', 'Copied'], ['failed', 'Copy failed']] as const) {
    const said = copyButtonHtml({ value: 'a', state });
    assert.ok(!/<button.*<\/button>/.exec(said)![0].includes(words), 'the words are not in the button, whose size they would change');
    assert.match(said, new RegExp(`data-result="${state}" popover="manual" aria-hidden="true">${words}</span><span [^>]*role="status">${words}<`));
    assert.ok(!said.includes('data-part="tip"'), 'no tooltip while the words stand');
    assert.match(pathHtml({ path: full, state }), /data-part="icon".*data-part="result"/, 'the icon keeps its place under the words');
  }
  assert.ok(!copyButtonHtml({ value: 'a' }).includes('data-align'));
  assert.match(copyButtonHtml({ value: 'a', align: 'end' }), /^<span class="dodd-copy" data-state="idle" data-align="end">/);
  assert.equal(renderToStaticMarkup(createElement(CopyButton, { value: 'a', align: 'end' })), copyButtonHtml({ value: 'a', align: 'end' }));
});

test('Path: hidden characters are shown by their code, right-to-left names stay apart, the copied value is exact', () => {
  const disguised = '/a/b/c/report\u202emd.exe';
  const html = pathHtml({ path: disguised });
  assert.ok(html.includes(`data-copy="${disguised}"`), 'the copied value is exact');
  assert.equal(html.split('\u202e').length, 2, 'the character itself is in the copied value only');
  assert.ok(html.includes('>/a/b/c/report[U+202E]md.exe</span>') && html.includes('data-part="tail">report[U+202E]md.exe<'));
  for (const [raw, code] of [['\n', '000A'], ['\r', '000D'], ['\t', '0009'], ['\u2028', '2028'], ['\u200f', '200F'], ['\u2067', '2067'], ['\u200b', '200B'], ['\u0085', '0085']]) {
    const shown = pathHtml({ path: `x${raw}y`, copy: false });
    assert.ok(shown.includes(`data-part="tail">x[U+${code}]y<`) && !shown.includes(raw!), code);
  }
  for (const part of ['\u{1f469}\u200d\u{1f467}', '\u2764\ufe0f', '1\ufe0f\u20e3', '\u{1f3f4}\u{e0067}\u{e0062}\u{e007f}', '\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645']) {
    assert.ok(pathHtml({ path: `a/${part}`, copy: false }).includes(part), `a part of an emoji or of a word stays: ${part}`);
  }
  for (const [raw, code] of [['\u200d', '200D'], ['\u200c', '200C'], ['\ufe0f', 'FE0F'], ['\u034f', '034F'], ['\u3164', '3164'], ['\u2800', '2800'], ['\u{e0041}', 'E0041']]) {
    assert.ok(pathHtml({ path: `x${raw}y`, copy: false }).includes(`x[U+${code}]y`), code);
  }
  const hebrew = pathHtml({ path: '/srv/atlas/ראשון/שני/report.md' });
  assert.ok(hebrew.includes('<bdi dir="ltr">…</bdi><span>/</span><bdi dir="ltr">ראשון</bdi><span>/</span><bdi dir="ltr">שני</bdi><span>/</span>'));
  assert.ok(!pathHtml({ path: '/srv/atlas/projects/report.md' }).includes('<bdi'));
  const name = `${'ש'.repeat(20)}.md`;
  assert.deepEqual(shortenPath(`/a/b/c/${name}`), { lead: '…/b/c/', head: name, tail: '' });
});

test('package metadata: generated files exist, Node 24 floor', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.engines.node, '>=24');
  for (const f of ['src/tokens/tokens.css', 'src/tokens/tokens.ts', 'src/icons/data.generated.ts', 'vendor/tabler/LICENSE', 'README.md']) assert.ok(existsSync(join(root, f)), f);
});

test('generated files are LF in a checkout: .gitattributes says so, and CRLF is caught as stale', () => {
  const generated = ['src/tokens/tokens.css', 'src/tokens/tokens.ts', 'src/icons/data.generated.ts', 'vendor/tabler/LICENSE'];
  let attrs = '';
  try {
    attrs = execFileSync('git', ['check-attr', 'text', 'eol', '--', ...generated], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    console.log('skip - not a git checkout: .gitattributes rule not checked');
  }
  if (attrs) for (const f of generated) assert.ok(attrs.includes(`${f}: eol: lf`) && attrs.includes(`${f}: text: auto`), `${f} is not text=auto eol=lf`);
  const tmp = mkdtempSync(join(tmpdir(), 'dodd-ui-crlf-'));
  try {
    const crlf = (p: string) => readFileSync(join(root, p), 'utf8').replace(/\r?\n/g, '\r\n');
    mkdirSync(join(tmp, 'src', 'tokens'), { recursive: true });
    mkdirSync(join(tmp, 'src', 'icons'), { recursive: true });
    mkdirSync(join(tmp, 'vendor', 'tabler'), { recursive: true });
    mkdirSync(join(tmp, 'scripts'));
    writeFileSync(join(tmp, 'src/tokens/tokens.json'), read('src/tokens/tokens.json'));
    for (const f of generated) writeFileSync(join(tmp, f), crlf(f));
    for (const f of ['package.json', 'scripts/icon-subset.json']) writeFileSync(join(tmp, f), read(f));
    assert.deepEqual(buildTokens({ check: true, dir: join(tmp, 'src/tokens') }), ['tokens.css', 'tokens.ts']);
    assert.deepEqual(vendorIcons({ check: true, root: tmp }), ['src/icons/data.generated.ts', 'vendor/tabler/LICENSE']);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('.gitattributes: a binary file under packages/ui is left alone, a text file is normalised to LF', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'dodd-ui-attrs-'));
  try {
    const git = (...args: string[]) => spawnSync('git', ['-c', 'core.autocrlf=false', ...args], { cwd: tmp, encoding: 'utf8' });
    if (git('init', '-q').status !== 0) return console.log('skip - git is unavailable: binary handling not checked');
    const rules = read('../../.gitattributes').split(/\r?\n/).filter((l) => l.startsWith('packages/ui/'));
    assert.ok(rules.length, 'rules for packages/ui are missing');
    for (const ext of ['woff', 'woff2', 'ttf', 'otf', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'ico']) assert.ok(rules.includes(`packages/ui/**/*.${ext} -text`), `no -text rule for .${ext}`);
    writeFileSync(join(tmp, '.gitattributes'), `${rules.join('\n')}\n`);
    mkdirSync(join(tmp, 'packages', 'ui'), { recursive: true });
    writeFileSync(join(tmp, 'packages/ui/font.woff2'), Buffer.from([0x77, 0x4f, 0x46, 0x32, 0x00, 0x0d, 0x0a, 0x00, 0xff]));
    writeFileSync(join(tmp, 'packages/ui/note.txt'), 'one\r\ntwo\r\n');
    writeFileSync(join(tmp, 'packages/ui/plain.png'), 'one\r\ntwo\r\n');
    assert.equal(git('add', '.').status, 0);
    const eol = git('ls-files', '--eol', '--', 'packages/ui').stdout;
    assert.match(eol, /i\/-text[^\n]*packages\/ui\/font\.woff2/, 'a binary file must stay binary');
    assert.match(eol, /i\/lf[^\n]*packages\/ui\/note\.txt/, 'a text file must be stored with LF');
    assert.match(eol, /i\/crlf[^\n]*packages\/ui\/plain\.png/, 'a listed binary type is never converted, whatever it holds');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('token source: a missing alias, an alias cycle and a non-string value are refused with a clear message', () => {
  assert.throws(() => flatten({ a: { x: '{b.nope}' }, b: { y: '1px' } }), /a\.x refers to \{b\.nope\}, which does not exist/);
  assert.throws(() => flatten({ a: '{b}', b: '{c}', c: '{a}' }), /alias cycle a -> b -> c -> a/);
  assert.throws(() => flatten({ a: '{a}' }), /alias cycle a -> a/);
  assert.throws(() => flatten({ a: { x: 4 } }), /a\.x must be a string or a group/);
  assert.deepEqual(flatten({ $comment: 'x', a: { b: '1px', c: '{a.b}' } }), { '--dodd-a-b': '1px', '--dodd-a-c': 'var(--dodd-a-b)' });
});

test('icon source: the root svg and repeated or malformed attributes are checked', () => {
  const svg = (root: string, body = '<path d="M0 0" />') => `<svg ${root}>${body}</svg>`;
  const ok = 'xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';
  assert.equal(parseSvg('ok', svg(ok)).length, 1);
  assert.throws(() => parseSvg('bad', svg(ok.replace('0 0 24 24', '0 0 16 16'))), /viewBox="0 0 16 16" differs/);
  assert.throws(() => parseSvg('bad', svg(`${ok} onload="x"`)), /root attribute onload is not allowed/);
  assert.throws(() => parseSvg('bad', svg(ok.replace('fill="none" ', ''))), /root attribute fill is missing/);
  assert.throws(() => parseSvg('bad', svg(`${ok} width="24"`)), /attribute width is repeated on <svg>/);
  assert.throws(() => parseSvg('bad', svg(ok, '<path d="M0 0" d="M1 1" />')), /attribute d is repeated on <path>/);
  assert.throws(() => parseSvg('bad', svg(ok, '<path d="M0 0" / >')), /unexpected markup/);
  assert.throws(() => parseSvg('bad', svg(`${ok} data-x=1`)), /malformed attributes on <svg>/);
});

test('runtime guards: own-property lookups, supported sizes only, never an empty accessible name', () => {
  for (const bad of ['constructor', '__proto__', 'toString', 'nope', '']) {
    assert.throws(() => iconSvg(bad as never), /unknown icon/, bad);
    assert.throws(() => statusHtml(bad as never), /unknown status/, bad);
  }
  for (const size of [0, 12, 18, 24, -16, NaN, '16', null]) {
    assert.throws(() => iconSvg('search', { size: size as never }), /unsupported icon size/, String(size));
  }
  assert.throws(() => strokeWidthFor(0 as never), /unsupported icon size/);
  for (const label of ['', '   ', '\n\t']) {
    const html = iconSvg('search', { label });
    assert.ok(html.includes('aria-hidden="true"') && !html.includes('aria-label'), `blank label ${JSON.stringify(label)} is decorative`);
  }
  assert.match(iconSvg('search', { label: '  Search  ' }), /role="img" aria-label="Search"/);
  for (const kind of STATUS_KINDS) {
    for (const label of ['', '  ']) assert.match(statusHtml(kind, { label }), new RegExp(`<span data-part="label">${STATUS_LABEL[kind]}</span>`));
  }
  assert.match(statusHtml('done', { label: ' Shipped ' }), /<span data-part="label">Shipped<\/span>/);
});

test('token source: unsafe values, unsafe keys and name collisions are refused', () => {
  for (const bad of ['red; color: blue', 'a } b', 'a { b', 'url(x)', 'URL(https://x.test)', '{Upper.case}', '{a b}', '{ok.name',
    '\\75rl(x)', 'red /* x', 'x */', '"open', "'Inter'", '"a(b"', 'a\nb', 'a\u0000b', 'a\u007fb', 'calc(1px', '1px)', ')(', '[1px', '1px]', '([)]',
    '<b', 'a > b', '1px !important', 'var(--dodd-color-canvas)', 'VAR(--x)', '', '   ']) {
    assert.throws(() => flatten({ a: bad }), /not allowed in a CSS value/, bad);
  }
  assert.deepEqual(flatten({ f: '"Space Grotesk", system-ui', e: 'cubic-bezier(0.2, 0, 0, 1)' }), { '--dodd-f': '"Space Grotesk", system-ui', '--dodd-e': 'cubic-bezier(0.2, 0, 0, 1)' });
  assert.deepEqual(flatten({ a: 'rgba(0, 0, 0, 0.5)', b: '{a} 1px', c: { d: '0 0 4px {a}' } }), {
    '--dodd-a': 'rgba(0, 0, 0, 0.5)', '--dodd-b': 'var(--dodd-a) 1px', '--dodd-c-d': '0 0 4px var(--dodd-a)',
  });
  for (const key of ['A', 'a b', 'a;b', 'a_b', '__proto__', 'a..b', '.a', 'a.', '-a', 'a--b', 'a/b', '']) {
    const source = JSON.parse(`{ ${JSON.stringify(key)}: "1px" }`);
    assert.throws(() => flatten(source), /may only hold a-z, 0-9/, JSON.stringify(key));
  }
  assert.throws(() => flatten({ g: { 'Bad Key': '1px' } }), /key "Bad Key" under g may only hold/);
  assert.throws(() => flatten({ 'a.b': '1px', a: { b: '2px' } }), /a\.b is defined twice/);
  assert.throws(() => flatten({ a: { b: '1px' }, 'a.b': '2px' }), /a\.b is defined twice/);
  assert.throws(() => flatten({ 'a.b': '1px', 'a-b': '2px' }), /a\.b and a-b both become --dodd-a-b/);
  assert.throws(() => flatten({ a: { b: '1px' }, 'a-b': '2px' }), /a\.b and a-b both become --dodd-a-b/);
  assert.deepEqual(flatten({ 'a.b': '1px', c: { d: '2px' } }), { '--dodd-a-b': '1px', '--dodd-c-d': '2px' });
});

test('icon names: only lower-case words joined by dashes reach the generator', () => {
  const svgFor = () => '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M0 0" /></svg>';
  for (const bad of ['__proto__', 'constructor ', 'Upper', 'a_b', 'a--b', '-a', 'a-', '../x', 'a/b', 'a.svg', '', 'a b', 5, null]) {
    assert.throws(() => renderIcons({ names: ['ok', bad as never], version: '1.0.0', svgFor }), /is not a valid icon name/, String(bad));
  }
  assert.throws(() => renderIcons({ names: ['a', 'a'], version: '1.0.0', svgFor }), /lists a name twice/);
  const out = renderIcons({ names: ['arrows-maximize', 'x1'], version: '1.0.0', svgFor });
  assert.ok(out.includes('"arrows-maximize": ') && out.includes('"x1": '));
  assert.ok(!Object.hasOwn(Object.getPrototypeOf({}), 'path'), 'the prototype stays untouched');
});

test('generator inputs: a bad JSON file or a missing package is reported by name', () => {
  assert.throws(() => vendorIcons({ check: true, resolvePackage: () => { throw new Error('Cannot find module'); } }), /@tabler\/icons package is not installed \(run: pnpm install\)/);
  const tmp = mkdtempSync(join(tmpdir(), 'dodd-ui-json-'));
  try {
    mkdirSync(join(tmp, 'scripts'));
    mkdirSync(join(tmp, 'src', 'tokens'), { recursive: true });
    writeFileSync(join(tmp, 'package.json'), read('package.json'));
    writeFileSync(join(tmp, 'scripts/icon-subset.json'), '{ "d36": [ "x", ');
    assert.throws(() => vendorIcons({ check: true, root: tmp }), (e: Error) => e.message.includes('icon-subset.json') && /JSON/.test(e.message));
    writeFileSync(join(tmp, 'scripts/icon-subset.json'), JSON.stringify({ d36: 'x', extra: [] }));
    assert.throws(() => vendorIcons({ check: true, root: tmp }), /"d36" must be a list of icon names/);
    writeFileSync(join(tmp, 'scripts/icon-subset.json'), JSON.stringify({ d36: ['__proto__'], extra: [] }));
    assert.throws(() => vendorIcons({ check: true, root: tmp }), /"__proto__" is not a valid icon name/);
    writeFileSync(join(tmp, 'package.json'), '{ "devDependencies": ');
    assert.throws(() => vendorIcons({ check: true, root: tmp }), (e: Error) => e.message.includes('package.json') && /JSON/.test(e.message));
    writeFileSync(join(tmp, 'src/tokens/tokens.json'), '{ "color": { ');
    assert.throws(() => buildTokens({ check: true, dir: join(tmp, 'src/tokens') }), (e: Error) => e.message.includes('tokens.json') && /JSON/.test(e.message));
    writeFileSync(join(tmp, 'src/tokens/tokens.json'), JSON.stringify({ a: 'x; y' }));
    assert.throws(() => buildTokens({ check: true, dir: join(tmp, 'src/tokens') }), /a holds a character or form that is not allowed/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('run directly through a junction or symlink, the generators still run', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'dodd-ui-link-'));
  try {
    const link = join(tmp, 'ui');
    symlinkSync(root, link, 'junction');
    for (const [script, out] of [['build-tokens.mjs', 'tokens up to date'], ['vendor-icons.mjs', 'icons up to date']]) {
      const res = spawnSync(process.execPath, [join(link, 'scripts', script), '--check'], { encoding: 'utf8' });
      assert.equal(res.status, 0, res.stderr);
      assert.equal(res.stdout.trim(), out, `${script} printed nothing through the link`);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

console.log(`${passed} tests passed`);
