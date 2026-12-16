#!/usr/bin/env node
// Check a built release artifact the way an install will read it, before it is published
// (docs/shipping.md, "Release artifacts"). The release workflow runs it on each OS right
// after build-artifact.mjs; a maintainer can run it on a local build.
//
//   node ops/scripts/artifact-check.mjs --tag v<X.Y.Z> --tarball <dodd-core-X.Y.Z-<platform>-<arch>.tar.gz>
//        --into <new folder> [--sums <SHA256SUMS file>] [--no-mcp]
//
// In order, stopping at the first failure:
//   1. the tarball and its manifest asset (`<stem>.dodd-release.json`, beside it) hash to
//      their lines in --sums (default `<tarball>.sha256`, what build-artifact.mjs writes);
//   2. gunzip (output capped) and readTar, then writeEntries into --into, which must be new
//      or empty;
//   3. the extracted dodd-release.json equals the manifest asset byte for byte, is valid, is
//      for --tag (its tag and version) and was built for this platform and arch;
//   4. createLink for each of the manifest's links, then verifyTree (every file, mode and
//      link; the manifest file pinned by the asset's digest);
//   5. unless --no-mcp, the MCP smoke: the extracted core's Dodd MCP server, started against
//      a throwaway copy of its own workspace template, must answer initialize and tools/list
//      (lib/versions.mjs smokeMcp). The copy is removed afterwards.
// The extracted folder is left in place for the next smoke (core-only-smoke.mjs --core).
import buffer from 'node:buffer';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { parseArgs } from 'node:util';
import { isMainModule } from '../../packages/core-lib/src/is-main.mjs';
import {
  MANIFEST_FILE, TAR_LIMITS, createLink, readTar, sha256File, validateManifest, verifyTree, writeEntries,
} from './lib/release-artifact.mjs';
import { smokeMcp } from './lib/versions.mjs';

class Refusal extends Error {}
const refuse = (msg) => {
  throw new Refusal(msg);
};

/** SHA256SUMS text as a Map of file name to lower-case hex digest. Malformed lines throw. */
export function parseSums(text) {
  const out = new Map();
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const m = /^([0-9a-fA-F]{64}) [ *](.+)$/.exec(line);
    if (!m) refuse(`not a SHA256SUMS line: ${JSON.stringify(line.slice(0, 120))}`);
    if (out.has(m[2])) refuse(`two SHA256SUMS lines for ${m[2]}`);
    out.set(m[2], m[1].toLowerCase());
  }
  return out;
}

/** The manifest asset's file name for a tarball's: `<stem>.dodd-release.json`. */
export const manifestAssetName = (tarballName) => tarballName.replace(/\.tar\.gz$/, `.${MANIFEST_FILE}`);

/** gunzip with the output capped (before readTar's own limits can apply). */
function gunzipCapped(file) {
  const cap = Math.min(buffer.constants.MAX_LENGTH, TAR_LIMITS.maxTotalBytes + 2 ** 28);
  return zlib.gunzipSync(fs.readFileSync(file), { maxOutputLength: cap });
}

/**
 * Steps 1-4: verify, extract and check one artifact. Returns { manifest, verify }.
 * Throws a Refusal naming the first problem.
 */
export function extractArtifact({ tag, tarball, into, sums = `${tarball}.sha256`, platform = process.platform, arch = process.arch, log = () => {} }) {
  const name = path.basename(tarball);
  if (!name.endsWith('.tar.gz')) refuse(`${name} is not a .tar.gz`);
  const assetName = manifestAssetName(name);
  const asset = path.join(path.dirname(tarball), assetName);
  for (const f of [tarball, asset, sums]) if (!fs.existsSync(f)) refuse(`missing ${f}`);
  const lines = parseSums(fs.readFileSync(sums, 'utf8'));
  for (const [file, n] of [[tarball, name], [asset, assetName]]) {
    const want = lines.get(n);
    if (!want) refuse(`${path.basename(sums)} has no line for ${n}`);
    if (sha256File(file) !== want) refuse(`${n} does not hash to its line in ${path.basename(sums)}`);
  }
  log(`ok   ${name} and ${assetName} match ${path.basename(sums)}`);

  let entries;
  try {
    entries = readTar(gunzipCapped(tarball));
  } catch (e) {
    refuse(`cannot read ${name}: ${e.message}`);
  }
  writeEntries(into, entries);
  log(`ok   extracted ${entries.length} entries into a new folder`);

  const assetBytes = fs.readFileSync(asset);
  const inside = path.join(into, MANIFEST_FILE);
  if (!fs.existsSync(inside) || !fs.readFileSync(inside).equals(assetBytes)) refuse(`${MANIFEST_FILE} inside the tarball is not the manifest asset ${assetName}`);
  let manifest;
  try {
    manifest = JSON.parse(assetBytes.toString('utf8'));
  } catch (e) {
    refuse(`${assetName} is not JSON: ${e.message}`);
  }
  const invalid = validateManifest(manifest);
  if (invalid.length) refuse(`${assetName} is not a valid release manifest: ${invalid.join('; ')}`);
  if (manifest.artifact !== name) refuse(`the manifest names ${manifest.artifact}, not ${name}`);
  if (manifest.tag !== tag || manifest.version !== tag.slice(1)) refuse(`the manifest is for ${manifest.tag} (version ${manifest.version}), not ${tag}`);
  if (manifest.platform !== platform || manifest.arch !== arch) refuse(`built for ${manifest.platform}-${manifest.arch}, checked on ${platform}-${arch}`);
  log(`ok   ${MANIFEST_FILE} is the manifest asset (${manifest.name} ${manifest.version}, ${manifest.platform}-${manifest.arch}, tag ${manifest.tag})`);

  for (const link of manifest.links) createLink(into, link);
  const verify = verifyTree(into, manifest, { manifestSha256: lines.get(assetName) });
  if (!verify.ok) {
    const parts = [
      verify.manifestFile !== 'ok' && `manifest file ${verify.manifestFile}`,
      ...['missing', 'extra', 'extraDirs', 'nativeChanged'].filter((k) => verify[k].length).map((k) => `${verify[k].length} ${k} (${verify[k].slice(0, 3).join(', ')})`),
      verify.changed.length && `${verify.changed.length} changed (${verify.changed.slice(0, 3).map((c) => `${c.path}: ${c.why}`).join(', ')})`,
      ...['missing', 'wrong', 'extra'].filter((k) => verify.links[k].length).map((k) => `${verify.links[k].length} ${k} link(s) (${verify.links[k].slice(0, 3).join(', ')})`),
    ].filter(Boolean);
    refuse(`the extracted tree does not match its manifest: ${parts.join('; ')}`);
  }
  log(`ok   verifyTree: ${manifest.files.length} files and ${manifest.links.length} links match ${MANIFEST_FILE}`);
  return { manifest, verify };
}

/** Step 5: the extracted core's MCP server against a throwaway copy of its workspace template. */
export function mcpSmoke(core, { timeoutMs } = {}) {
  const template = path.join(core, 'templates', 'workspace');
  if (!fs.existsSync(template)) refuse(`no workspace template in the artifact (${path.join('templates', 'workspace')})`);
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'dodd-artifact-mcp-'));
  try {
    fs.cpSync(template, ws, { recursive: true });
    const r = smokeMcp(core, ws, timeoutMs ? { timeoutMs } : {});
    if (!r.ok) refuse(`the MCP smoke failed: ${r.error}`);
    return r;
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
}

export async function main(argv = process.argv.slice(2)) {
  const { values } = parseArgs({ args: argv, options: { tag: { type: 'string' }, tarball: { type: 'string' }, into: { type: 'string' }, sums: { type: 'string' }, 'no-mcp': { type: 'boolean', default: false } } });
  if (!/^v\d+\.\d+\.\d+$/.test(values.tag ?? '') || !values.tarball || !values.into) refuse('usage: artifact-check.mjs --tag v<X.Y.Z> --tarball <file.tar.gz> --into <new folder> [--sums <file>] [--no-mcp]');
  const tarball = path.resolve(values.tarball);
  const into = path.resolve(values.into);
  const log = (s) => console.log(`[artifact-check] ${s}`);
  extractArtifact({ tag: values.tag, tarball, into, sums: values.sums ? path.resolve(values.sums) : undefined, log });
  if (values['no-mcp']) log('MCP smoke skipped (--no-mcp)');
  else log(`ok   MCP smoke: the server answers (${mcpSmoke(into).tools} tools)`);
}

if (isMainModule(import.meta.url)) {
  try {
    await main();
  } catch (e) {
    console.error(`[artifact-check] ${e instanceof Refusal ? 'refused' : 'failed'}: ${e.message}`);
    process.exit(1);
  }
}
