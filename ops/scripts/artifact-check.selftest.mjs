#!/usr/bin/env node
// Self-test for artifact-check.mjs, on fixture artifacts built with assembleArtifact in a
// temp folder: no network, no pnpm, no Next build. A good artifact extracts, links and
// verifies, and its (fake) MCP server answers; every tampering the release workflow must
// catch is refused: a changed tarball or manifest asset, a missing SHA256SUMS line, a
// manifest asset that is not the one inside, a file that differs from the manifest, the
// wrong platform, a folder that is not empty, and a server that does not answer.
//
//   node ops/scripts/artifact-check.selftest.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CORE_REPO, MANIFEST_FILE, assembleArtifact, describeFile, manifestJson, removeTree, scanTree, writeTarGz } from './lib/release-artifact.mjs';
import { extractArtifact, manifestAssetName, mcpSmoke, parseSums } from './artifact-check.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(HERE, 'artifact-check.mjs');
const WIN = process.platform === 'win32';
let passed = 0;
let failed = 0;
function check(name, ok, detail) {
  if (ok) passed++;
  else {
    failed++;
    console.log(`FAIL ${name}${detail === undefined ? '' : `\n     ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`);
  }
}
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const refusal = (fn, re) => {
  try {
    fn();
    return `no error (expected ${re})`;
  } catch (e) {
    return re.test(e.message) ? true : e.message;
  }
};

const RELEASE = {
  kind: 'core', name: 'dodd-core', repo: CORE_REPO, version: '1.2.3', commit: 'ab'.repeat(20), sourceDateEpoch: 1700000000,
  platform: process.platform, arch: process.arch, node: { version: process.version, abi: process.versions.modules },
};
const STEM = `dodd-core-1.2.3-${process.platform}-${process.arch}`;

// A fake Dodd MCP server: answers initialize and tools/list with two tools.
const FAKE_MCP = `let b = '';
process.stdin.on('data', (d) => { b += d; let i; while ((i = b.indexOf('\\n')) >= 0) { const l = b.slice(0, i); b = b.slice(i + 1); if (!l.trim()) continue; const m = JSON.parse(l);
  if (m.method === 'initialize') process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1.2.3' } } }) + '\\n');
  else if (m.method === 'tools/list') process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { tools: [{ name: 'a', inputSchema: { type: 'object' } }, { name: 'b', inputSchema: { type: 'object' } }] } }) + '\\n'); } });
`;

/** A small core tree: a workspace package linked into node_modules, the fake server, the template. */
function makeTree(root) {
  const put = (rel, text) => {
    const f = path.join(root, ...rel.split('/'));
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, text);
  };
  put('package.json', '{"name":"dodd","version":"1.2.3"}\n');
  put('packages/core-lib/package.json', '{"name":"@dodd/core-lib"}\n');
  put('packages/core-lib/index.js', 'export const x = 1;\n');
  put('services/mcp/bin/dodd-mcp.mjs', FAKE_MCP);
  put('templates/workspace/dodd.config.yaml', 'moduleRoots: []\n');
  put('templates/workspace/content/missions/general/README.md', '# General\n');
  put('docs/café notes.md', 'non-ASCII and a space\n');
  fs.mkdirSync(path.join(root, 'node_modules', '@dodd'), { recursive: true });
  fs.symlinkSync(WIN ? path.join(root, 'packages', 'core-lib') : '../../packages/core-lib', path.join(root, 'node_modules', '@dodd', 'core-lib'), WIN ? 'junction' : 'dir');
  return root;
}

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-artifact-check-')));
/** A fresh artifact in <tmp>/<label>/out; returns assembleArtifact's result and the tree. */
async function artifact(label) {
  const root = makeTree(path.join(tmp, label, 'tree'));
  return { root, ...(await assembleArtifact({ root, outDir: path.join(tmp, label, 'out'), release: RELEASE })) };
}
const into = (label) => path.join(tmp, label, 'core with space');

try {
  // ---------------------------------------------------------------- pure parts
  const s = parseSums(`${'A'.repeat(64)}  x.tar.gz\r\n${'b'.repeat(64)} *y.json\n\n`);
  check('parseSums: text and binary markers, CRLF, lower-cases the digest', s.get('x.tar.gz') === 'a'.repeat(64) && s.get('y.json') === 'b'.repeat(64) && s.size === 2);
  check('parseSums: a malformed line is refused', refusal(() => parseSums('abc  x.tar.gz\n'), /not a SHA256SUMS line/) === true);
  check('parseSums: two lines for one file are refused', refusal(() => parseSums(`${'a'.repeat(64)}  x\n${'b'.repeat(64)}  x\n`), /two SHA256SUMS lines/) === true);
  check('manifestAssetName', manifestAssetName('dodd-core-1.2.3-win32-x64.tar.gz') === 'dodd-core-1.2.3-win32-x64.dodd-release.json');

  // ---------------------------------------------------------------- a good artifact, end to end through the CLI
  const good = await artifact('good');
  check('the fixture artifact has its link', good.manifest.links.length === 1 && good.manifest.links[0].path === 'node_modules/@dodd/core-lib');
  let r = spawnSync(process.execPath, [SCRIPT, '--tag', 'v1.2.3', '--tarball', good.tarball, '--into', into('good')], { encoding: 'utf8' });
  check('CLI: a good artifact passes, MCP smoke included', r.status === 0 && /verifyTree: \d+ files and 1 links match/.test(r.stdout) && /MCP smoke: the server answers \(2 tools\)/.test(r.stdout), r.stdout + r.stderr);
  check('CLI: the link resolves in the extracted folder', fs.readFileSync(path.join(into('good'), 'node_modules', '@dodd', 'core-lib', 'index.js'), 'utf8') === 'export const x = 1;\n');
  check('CLI: the extracted folder is kept for the next smoke', fs.existsSync(path.join(into('good'), 'dodd-release.json')));
  r = spawnSync(process.execPath, [SCRIPT, '--tag', 'v1.2.3', '--tarball', good.tarball, '--into', into('good')], { encoding: 'utf8' });
  check('CLI: a folder that is not empty is refused', r.status === 1 && /not empty/.test(r.stderr), r.stdout + r.stderr);
  r = spawnSync(process.execPath, [SCRIPT, '--tag', 'v1.2.3', '--tarball', good.tarball], { encoding: 'utf8' });
  check('CLI: --into is required', r.status === 1 && /usage/.test(r.stderr), r.stderr);
  r = spawnSync(process.execPath, [SCRIPT, '--tarball', good.tarball, '--into', path.join(tmp, 'good', 'notag')], { encoding: 'utf8' });
  check('CLI: --tag is required', r.status === 1 && /usage/.test(r.stderr) && !fs.existsSync(path.join(tmp, 'good', 'notag')), r.stderr);
  r = spawnSync(process.execPath, [SCRIPT, '--tag', 'v1.2.4', '--tarball', good.tarball, '--into', path.join(tmp, 'good', 'othertag'), '--no-mcp'], { encoding: 'utf8' });
  check('CLI: an artifact of another tag is refused', r.status === 1 && /the manifest is for v1\.2\.3 \(version 1\.2\.3\), not v1\.2\.4/.test(r.stderr), r.stdout + r.stderr);
  const combined = path.join(tmp, 'good', 'SHA256SUMS');
  fs.writeFileSync(combined, `${'c'.repeat(64)}  dodd-core-9.9.9-linux-x64.tar.gz\n${fs.readFileSync(good.sumsFile, 'utf8')}`);
  r = spawnSync(process.execPath, [SCRIPT, '--tag', 'v1.2.3', '--tarball', good.tarball, '--into', path.join(tmp, 'good', 'again'), '--sums', combined, '--no-mcp'], { encoding: 'utf8' });
  check('CLI: a combined SHA256SUMS works with --sums; --no-mcp skips the smoke', r.status === 0 && /MCP smoke skipped/.test(r.stdout), r.stdout + r.stderr);

  // ---------------------------------------------------------------- tampering
  const t1 = await artifact('tarball');
  const bytes = fs.readFileSync(t1.tarball);
  bytes[bytes.length - 20] ^= 1;
  fs.writeFileSync(t1.tarball, bytes);
  check('a changed tarball is refused before it is read', refusal(() => extractArtifact({ tag: 'v1.2.3', tarball: t1.tarball, into: into('tarball') }), /does not hash to its line/) === true);
  check('nothing was extracted from it', !fs.existsSync(into('tarball')));

  const t2 = await artifact('asset');
  fs.appendFileSync(t2.manifestFile, ' ');
  check('a changed manifest asset is refused', refusal(() => extractArtifact({ tag: 'v1.2.3', tarball: t2.tarball, into: into('asset') }), /dodd-release\.json does not hash/) === true);

  const t3 = await artifact('noline');
  fs.writeFileSync(t3.sumsFile, fs.readFileSync(t3.sumsFile, 'utf8').split('\n')[0] + '\n');
  check('a SHA256SUMS without the manifest asset line is refused', refusal(() => extractArtifact({ tag: 'v1.2.3', tarball: t3.tarball, into: into('noline') }), /has no line for .*dodd-release\.json/) === true);

  // A manifest asset that is valid and in SHA256SUMS, but is not the one inside the tarball.
  const t4 = await artifact('swap');
  const other = { ...JSON.parse(fs.readFileSync(t4.manifestFile, 'utf8')), buildId: 'other' };
  fs.writeFileSync(t4.manifestFile, manifestJson(other));
  fs.writeFileSync(t4.sumsFile, `${sha(fs.readFileSync(t4.tarball))}  ${path.basename(t4.tarball)}\n${sha(fs.readFileSync(t4.manifestFile))}  ${path.basename(t4.manifestFile)}\n`);
  check('a manifest asset that is not the one inside is refused', refusal(() => extractArtifact({ tag: 'v1.2.3', tarball: t4.tarball, into: into('swap') }), /inside the tarball is not the manifest asset/) === true);

  // Tarball and SHA256SUMS both rewritten (as a compromised builder could), but a file no longer
  // matches the manifest: verifyTree catches it.
  const t5 = await artifact('content');
  const lib = path.join(t5.root, 'packages', 'core-lib', 'index.js');
  fs.writeFileSync(lib, 'export const x = 2;\n');
  const entries = [...scanTree(t5.root).files, { path: MANIFEST_FILE, abs: path.join(t5.root, MANIFEST_FILE) }].map((f) => describeFile(f));
  await writeTarGz(t5.root, entries, t5.tarball, { mtime: RELEASE.sourceDateEpoch });
  fs.writeFileSync(t5.sumsFile, `${sha(fs.readFileSync(t5.tarball))}  ${path.basename(t5.tarball)}\n${sha(fs.readFileSync(t5.manifestFile))}  ${path.basename(t5.manifestFile)}\n`);
  check('a file that differs from the manifest is refused', refusal(() => extractArtifact({ tag: 'v1.2.3', tarball: t5.tarball, into: into('content') }), /does not match its manifest: .*changed \(packages\/core-lib\/index\.js: content\)/) === true);

  const t6 = await artifact('platform');
  const otherPlatform = process.platform === 'linux' ? 'darwin' : 'linux';
  check('an artifact for another platform is refused', refusal(() => extractArtifact({ tag: 'v1.2.3', tarball: t6.tarball, into: into('platform'), platform: otherPlatform }), new RegExp(`checked on ${otherPlatform}`)) === true);

  // ---------------------------------------------------------------- the MCP smoke
  const quiet = path.join(tmp, 'quiet');
  fs.mkdirSync(path.join(quiet, 'services', 'mcp', 'bin'), { recursive: true });
  fs.mkdirSync(path.join(quiet, 'templates', 'workspace'), { recursive: true });
  fs.writeFileSync(path.join(quiet, 'services', 'mcp', 'bin', 'dodd-mcp.mjs'), 'process.exit(3);\n');
  check('a server that exits without answering fails the smoke', refusal(() => mcpSmoke(quiet, { timeoutMs: 20000 }), /MCP smoke failed: no initialize answer/) === true);
  fs.rmSync(path.join(quiet, 'templates'), { recursive: true });
  check('an artifact without the workspace template fails the smoke', refusal(() => mcpSmoke(quiet), /no workspace template/) === true);
  const before = fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('dodd-artifact-mcp-')).length;
  mcpSmoke(into('good'));
  check('the throwaway workspace is removed', fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('dodd-artifact-mcp-')).length === before);
} finally {
  removeTree(tmp);
}

console.log(`artifact-check selftest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
