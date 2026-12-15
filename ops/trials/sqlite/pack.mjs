// Build only the persistence slice. Do not import this from a shipping entry point.
import { cpSync, copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
const require = createRequire(join(root, 'packages/run-state/package.json'));
const [driver, output, binding] = process.argv.slice(2);
if (!output || !['native', 'builtin'].includes(driver) || (driver === 'builtin' && binding)) {
  throw new Error('Usage: node pack.mjs native|builtin NEW_DIRECTORY [target better_sqlite3.node]');
}
const dest = resolve(output);
mkdirSync(dest); // Refuse to overlay a previous artifact.
const esbuild = require(require.resolve('esbuild', { paths: [join(root, 'node_modules/.pnpm/node_modules')] }));
const alias = driver === 'builtin' ? { 'better-sqlite3': join(here, 'builtin.mjs') } : {};
await esbuild.build({
  absWorkingDir: root, platform: 'node', format: 'cjs', target: 'node22',
  outdir: dest, bundle: true, alias,
  external: driver === 'native' ? ['better-sqlite3'] : [],
  outExtension: { '.js': '.cjs' },
  entryPoints: {
    trial: join(here, 'trial.cjs'),
    content: 'packages/content-index/src/selftest.ts',
    runs: 'packages/run-state/src/selftest.ts',
  },
});
if (driver === 'native') {
  const pkg = require.resolve('better-sqlite3/package.json');
  const local = createRequire(pkg);
  const bindings = local.resolve('bindings/package.json');
  const uri = createRequire(bindings).resolve('file-uri-to-path/package.json');
  // Preserve Node's runtime binding lookup in a relocatable, ordinary node_modules.
  for (const manifest of [pkg, bindings, uri]) {
    const from = dirname(manifest);
    const target = join(dest, 'node_modules', basename(from));
    mkdirSync(target, { recursive: true });
    copyFileSync(manifest, join(target, 'package.json'));
    if (manifest === pkg) {
      cpSync(join(from, 'lib'), join(target, 'lib'), { recursive: true });
      const release = join(target, 'build/Release');
      mkdirSync(release, { recursive: true });
      copyFileSync(binding ?? join(from, 'build/Release/better_sqlite3.node'), join(release, 'better_sqlite3.node'));
    } else {
      const { main } = JSON.parse(readFileSync(manifest, 'utf8'));
      copyFileSync(join(from, main || 'index.js'), join(target, main || 'index.js'));
    }
  }
}
writeFileSync(join(dest, 'package.json'), JSON.stringify({ private: true, trialDriver: driver }));
