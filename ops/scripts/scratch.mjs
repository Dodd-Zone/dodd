#!/usr/bin/env node
// Scratch folders for shell users and agents: a folder under <os temp>/dodd-scratch that has an
// owner marker, so ops/scripts/scratch-sweep.mjs knows whose it is (lib/scratch.mjs).
//
//   node ops/scripts/scratch.mjs new <label> [--keep-until <ISO date | 12h | 3d>] [--owner-pid <pid>]
//        prints the new folder's path (and nothing else), for  DIR=$(node ops/scripts/scratch.mjs new review)
//        The folder stays until you remove it. Its owner is --owner-pid, default the process that ran
//        this command (your shell), which may be gone a second later (one shell per tool call), so it is
//        also kept until --keep-until, default 24h from now: the sweeper does not touch it before then.
//   node ops/scripts/scratch.mjs rm [--force] <absolute folder>
//        removes a folder made by `new` (or any folder directly under the scratch root); refuses
//        an empty or relative path, anything else, links included, a folder whose owner process is
//        still running and one whose keep_until is still in the future: someone else's run may be using
//        it. Allowed without --force when the owner is the shell that runs this command, and (keep_until
//        only) when the folder was made under the same T3CODE_THREAD_ID. --force keeps every other check.
//   node ops/scripts/scratch.mjs root
//        prints the scratch root.
//
// A script that can import Node modules uses createScratch() instead, which also removes the folder
// when the process ends.

import fs from 'node:fs';
import path from 'node:path';
import { isMainModule } from '../../packages/core-lib/src/is-main.mjs';
import { createScratch, ensureRoot, isPidAlive, ownerPlatform, readMarker, removeTree, scratchRoot } from './lib/scratch.mjs';

const usage = () => fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').filter((l) => l.startsWith('//')).map((l) => l.slice(3)).join('\n');

/** `12h`, `3d` (from now) or an ISO date. */
export function parseKeepUntil(v, now = Date.now()) {
  const m = /^(\d+(?:\.\d+)?)([hd])$/.exec(String(v));
  if (m) return new Date(now + Number(m[1]) * (m[2] === 'h' ? 3_600_000 : 86_400_000));
  const t = Date.parse(v);
  if (!Number.isFinite(t)) throw new Error(`--keep-until needs an ISO date, 12h or 3d: ${v}`);
  return new Date(t);
}

export function main(argv = process.argv.slice(2), out = console.log) {
  const [cmd, ...rest] = argv;
  try {
    if (cmd === 'root') { out(scratchRoot()); return 0; }
    if (cmd === 'new') {
      const o = { label: null, keepUntil: null, ownerPid: process.ppid };
      for (let i = 0; i < rest.length; i++) {
        if (rest[i] === '--keep-until') o.keepUntil = parseKeepUntil(rest[++i] ?? '');
        else if (rest[i] === '--owner-pid') { o.ownerPid = Number(rest[++i]); if (!Number.isInteger(o.ownerPid) || o.ownerPid <= 0) throw new Error('--owner-pid needs a process id'); }
        else if (rest[i].startsWith('-')) throw new Error(`unknown option ${rest[i]}`);
        else if (o.label == null) o.label = rest[i];
        else throw new Error('one label only');
      }
      if (!o.label) throw new Error('new needs a label');
      // keep: true: this command exits at once, the folder must outlive it. Its owner (the caller's shell) may be gone
      // as soon as this tool call ends, so it is protected for 24 h unless the caller says otherwise.
      out(createScratch(o.label, { keep: true, keepUntil: o.keepUntil ?? new Date(Date.now() + 86_400_000), ownerPid: o.ownerPid }).dir);
      return 0;
    }
    if (cmd === 'rm') {
      const force = rest.includes('--force');
      const args = rest.filter((a) => a !== '--force');
      if (args.length !== 1) throw new Error('rm needs one folder');
      // An unset variable gives an empty string, which path.resolve turns into the working folder.
      if (args[0].trim() === '' || !path.isAbsolute(args[0])) throw new Error(`rm needs the absolute path of a folder, got "${args[0]}"`);
      const root = ensureRoot();
      const dir = path.resolve(args[0]);
      let st;
      try { st = fs.lstatSync(dir); } catch (e) { if (e.code === 'ENOENT') return 0; throw e; }
      if (st.isSymbolicLink() || !st.isDirectory()) throw new Error(`${dir} is not a plain folder: refusing`);
      if (path.dirname(fs.realpathSync.native(dir)) !== fs.realpathSync.native(root)) throw new Error(`${dir} is not directly under ${root}: refusing`);
      const m = readMarker(dir);
      const here = ownerPlatform();
      const mine = m && m.pid === process.ppid && m.platform === here.platform && (m.wsl ?? null) === here.wsl; // made by this very shell
      if (!force && m && !mine && m.platform === here.platform && (m.wsl ?? null) === here.wsl && isPidAlive(m.pid)) {
        throw new Error(`${dir} belongs to the running process ${m.pid}: refusing (--force removes it anyway)`);
      }
      const thread = process.env.T3CODE_THREAD_ID;
      if (!force && m && !mine && Date.parse(m.keep_until) > Date.now() && !(thread && m.thread === thread)) {
        throw new Error(`${dir} is kept until ${m.keep_until} and was not made by this thread or shell: refusing (--force removes it anyway)`);
      }
      removeTree(dir);
      return 0;
    }
    console.error(usage());
    return cmd === '-h' || cmd === '--help' ? 0 : 2;
  } catch (e) {
    console.error(`scratch: ${e.message}`);
    return 2;
  }
}

if (isMainModule(import.meta.url)) process.exit(main());
