// Hermetic self-test: tokens, icons and status. Run with `pnpm --filter @dodd/ui selftest`.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { buildTokens, flatten } from '../scripts/build-tokens.mjs';
import { vendorIcons, parseSvg } from '../scripts/vendor-icons.mjs';
import { cssVariables, tokens, cssVar } from './tokens/tokens.ts';
import { Icon, iconSvg, iconNodes, isIconName, strokeWidthFor, tablerVersion, STATUS_KINDS, STATUS_LABEL, Status, statusHtml } from './index.ts';

const renderToStaticMarkup = (node: Parameters<typeof render>[0]) => render(node);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');
let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
};

// The names in the design direction's D36 icon map, written out here on purpose:
// a name dropped from the subset must fail this test.
const D36 = [
  'layout-dashboard', 'clipboard-search', 'folders', 'briefcase', 'books', 'activity', 'server', 'plus', 'search',
  'message-dots', 'copy', 'x', 'maximize', 'arrow-up-right', 'chevron-right', 'chevron-down', 'grip-vertical', 'filter',
  'dots', 'calendar', 'settings', 'lock', 'user', 'robot-face', 'messages', 'clock-play', 'player-play', 'terminal',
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
  assert.equal(cssVariables['--dodd-type-page-title-size'], '20px');
  assert.equal(cssVariables['--dodd-radius-md'], '6px');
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

test('vendored icons: pinned version, licence kept, safe markup only', () => {
  const pinned = JSON.parse(read('package.json')).devDependencies['@tabler/icons'];
  assert.equal(tablerVersion, pinned);
  assert.match(read('vendor/tabler/LICENSE'), /MIT License[\s\S]*Permission is hereby granted/);
  assert.match(read('src/icons/data.generated.ts'), /vendor\/tabler\/LICENSE/);
  for (const name of Object.keys(iconNodes)) assert.ok(!/script|href|url\(|http|style|on[a-z]+=/i.test(iconSvg(name as never)), name);
  assert.throws(() => parseSvg('bad', '<svg><script>alert(1)</script></svg>'), /unexpected markup/);
  assert.throws(() => parseSvg('bad', '<svg><path d="M0 0" onload="x"/></svg>'), /not allowed/);
  assert.throws(() => parseSvg('bad', '<svg><image href="x"/></svg>'), /unexpected markup/);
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

test('package metadata: generated files exist, Node 24 floor', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.engines.node, '>=24');
  for (const f of ['src/tokens/tokens.css', 'src/tokens/tokens.ts', 'src/icons/data.generated.ts', 'vendor/tabler/LICENSE', 'README.md']) assert.ok(existsSync(join(root, f)), f);
});

console.log(`${passed} tests passed`);
