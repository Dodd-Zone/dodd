// Builds the examples page: one self-contained HTML file with every example of the library.
//   node scripts/examples-page.mjs <file.html>
// The browser tests (apps/control-plane/e2e/specs/20-ui-actions.spec.mjs) use the same page. The bundler is the esbuild that tsx,
// a devDependency here, brings with it, so the package adds no dependency of its own.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMainModule } from '@dodd/core-lib/is-main';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const CSS = [
  'tokens/tokens', 'focus/focus', 'status/status', 'tooltip/tooltip', 'button/button', 'text-link/text-link',
  'count-badge/count-badge', 'key/key', 'tag/tag', 'owner-mark/owner-mark', 'working-now/working-now', 'risk-mark/risk-mark', 'time/time',
  'sparkline/sparkline', 'metric/metric', 'value-widget/value-widget', 'progress/progress', 'steps/steps',
  'run-dots/run-dots', 'health-strip/health-strip', 'flow-chart/flow-chart',
  'row/row', 'disclosure/disclosure', 'toolbar/toolbar', 'show-more/show-more', 'empty-state/empty-state', 'skeleton/skeleton', 'board/board',
  'copy/copy', 'path/path', 'menu/menu', 'confirm/confirm', 'properties/properties', 'applied-confirmation/applied-confirmation', 'decision-bar/decision-bar',
  'toast/toast', 'inline-alert/inline-alert', 'freshness/freshness', 'form-section/form-section', 'save-bar/save-bar',
  'section-header/section-header', 'local-tabs/local-tabs', 'record-header/record-header', 'side-panel/side-panel',
  'document/document', 'code-block/code-block', 'compare-files/compare-files', 'log/log', 'transcript/transcript',
  'field/field', 'text-field/text-field', 'search-field/search-field', 'choice/choice', 'choice-chips/choice-chips', 'switch/switch',
  'sheet/sheet', 'dialog/dialog', 'select/select', 'combobox/combobox', 'date-picker/date-picker', 'time-picker/time-picker', 'path-picker/path-picker',
  'colour-field/colour-field', 'editable-collection/editable-collection',
  'schedule-editor/schedule-editor',
  'examples/examples',
];

/** `strict`: with React's development build, whose strict mode runs every effect twice. */
export async function examplesPage({ strict = false } = {}) {
  const require = createRequire(import.meta.url);
  const from = (pkg) => createRequire(require.resolve(`${pkg}/package.json`));
  const esbuild = from('tsx')('esbuild');
  const { outputFiles } = await esbuild.build({
    entryPoints: [join(root, 'src/examples/page.tsx')],
    bundle: true, write: false, minify: true, format: 'iife', platform: 'browser', target: 'es2022', jsx: 'automatic',
    // esbuild does not follow pnpm's junctions on Windows, so react-dom's own dependency is named here.
    alias: { scheduler: from('react-dom').resolve('scheduler') },
    define: { 'process.env.NODE_ENV': strict ? '"development"' : '"production"' },
    logLevel: 'error',
  });
  const css = CSS.map((name) => readFileSync(join(root, 'src', `${name}.css`), 'utf8')).join('\n');
  const script = outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>@dodd/ui examples</title>
<style>${css}</style></head><body><div id="root"></div><script>globalThis.doddEvents = [];</script><script>${script}</script></body></html>
`;
}

if (isMainModule(import.meta.url)) {
  const [file] = process.argv.slice(2);
  if (!file) {
    console.error('usage: node scripts/examples-page.mjs <file.html>');
    process.exit(2);
  }
  writeFileSync(file, await examplesPage());
  console.log(`wrote ${file}`);
}
