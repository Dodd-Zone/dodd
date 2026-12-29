// Release provenance of an installed pack folder (E2, contract 1.3): is this folder exactly a trusted
// repo's release tag? `verifyRelease` answers with { ok: true, source, repo, commit } or with the first
// failing step's stable code. It reads git only: no fetch, no network (except `ssh -G`, which reads the
// local SSH configuration), and it never writes.
//
// Steps, each with its code:
//   1 not-a-checkout     dir is the top of a Git checkout (or a worktree of a bare store)
//   2 no-origin          it has an `origin` remote
//     untrusted-origin   whose URL is a GitHub repository of a trusted owner (TRUSTED_SOURCES), or the one
//                        repository a source names (a community pack's, pack-trust.mjs communitySource)
//   3 tag-missing        refs/tags/v<version> exists and peels to a commit C
//   4 tag-not-on-main    C is reachable from origin's main (the S-15 rule, releases.mjs releaseTagState)
//   5 head-not-at-tag    HEAD is C
//   6 tree-dirty         every file of C is in the folder with C's exact bytes (a CRLF checkout is
//                        dirty), and nothing else is there, ignored files included, except the root
//                        node_modules/ folder
//   7 manifest-mismatch  dodd.pack.yaml at C is a valid dodd.pack/1 manifest with the expected id, its
//                        version equals the tag and package.json's version, and it has no `artifact` key
//
// An origin URL may hold credentials (a token as the user info of an https URL). Nothing returned or logged here
// contains the raw URL: messages name only the host, owner and repository.
//
// Selftest: node ops/scripts/pack-provenance.selftest.mjs

import { execFileSync } from '../../../packages/core-lib/src/child-process.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { TRUSTED_SOURCES, parsePackManifest } from '../../../packages/core-lib/src/pack-host.mjs';

const SEMVER = /^\d+\.\d+\.\d+$/;
const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9_-]{0,38})$/;
const REPO = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

/** Run a program (with `input` on stdin and `env` when given); stdout as text, or a throw on a non-zero exit. Tests replace it. */
export function defaultExec(file, args, { cwd, input, env, timeout = 30000 } = {}) {
  return execFileSync(file, args, { cwd, input, env, encoding: 'utf8', stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'], windowsHide: true, timeout, maxBuffer: 64 * 1024 * 1024 });
}

/**
 * Split an origin URL into { scheme, host, owner, repo } without its user info, or null. Accepted:
 * https://[user[:pass]@]host/<owner>/<repo>[.git], ssh://[user@]host/<owner>/<repo>[.git] and
 * [user@]host:<owner>/<repo>[.git]. No port, query, fragment or extra path segment.
 */
export function parseOriginUrl(url) {
  if (typeof url !== 'string') return null;
  const u = url.trim();
  let m = /^(https|ssh):\/\/(?:[^@/]*@)?([^/:@]+)\/([^/]+)\/([^/]+?)\/?$/i.exec(u);
  let scheme;
  if (m) scheme = m[1].toLowerCase();
  else {
    m = /^(?:[^@/:]+@)?([^/:@]+):(?!\/)([^/]+)\/([^/]+?)\/?$/.exec(u);
    if (!m) return null;
    m = [m[0], 'scp', ...m.slice(1)];
    scheme = 'scp';
  }
  const host = m[2].toLowerCase();
  const owner = m[3];
  const repo = m[4].replace(/\.git$/i, '');
  // A host starting with '-' would read as an option to `ssh -G`.
  if (host.startsWith('-') || !OWNER.test(owner) || !REPO.test(repo) || /\.git$/i.test(repo)) return null;
  return { scheme, host, owner, repo };
}

/** The host an SSH alias resolves to (`ssh -G`), or null when ssh cannot say. */
function sshHostname(alias, exec) {
  try {
    const out = exec('ssh', ['-G', alias]);
    const line = String(out).split(/\r?\n/).find((l) => /^hostname\s/i.test(l));
    return line ? line.split(/\s+/)[1].toLowerCase() : null;
  } catch {
    return null;
  }
}

/**
 * Which trusted source an origin URL belongs to: { ok: true, source, repo, where } or { ok: false, where, unresolved? }.
 * A source with a `repo` matches that repository only. `where` is the URL without user info, for messages. A
 * dotless SSH host is an alias and counts only when `ssh -G <alias>` reports the source's host. `unresolved` says
 * that the names are a source's and only the alias means nothing on this machine, so it may be the source all the same.
 */
export function trustedOrigin(url, { sources = TRUSTED_SOURCES, exec = defaultExec } = {}) {
  const o = parseOriginUrl(url);
  if (!o) return { ok: false, where: 'an origin URL that is not a GitHub repository URL' };
  const where = `${o.host}/${o.owner}/${o.repo}`;
  const alias = o.scheme !== 'https' && !o.host.includes('.');
  const host = alias ? sshHostname(o.host, exec) ?? `${o.host} (unresolved SSH alias)` : o.host;
  const named = Object.entries(sources).filter(([, s]) => s.kind === 'github' && o.owner.toLowerCase() === s.owner.toLowerCase() && (s.repo === undefined || o.repo.toLowerCase() === s.repo.toLowerCase()));
  const from = named.find(([, s]) => host === s.host.toLowerCase());
  if (from) return { ok: true, source: from[0], repo: o.repo, where };
  // ssh answers with the alias itself when its configuration does not know it.
  return { ok: false, where: host === o.host ? where : `${where} (host ${host})`, ...(alias && named.length && !host.includes('.') && { unresolved: true }) };
}

const fail = (code, message) => ({ ok: false, code, message });

/** Real path, case-folded on Windows, for comparing a folder with git's top level. */
function same(a, b) {
  const real = (p) => {
    try {
      return fs.realpathSync.native(p);
    } catch {
      return path.resolve(p);
    }
  };
  const norm = (p) => (process.platform === 'win32' ? real(p).toLowerCase() : real(p));
  return norm(a) === norm(b);
}

/** NUL-separated git output as a list, empty strings dropped. */
const zlist = (out) => String(out).split('\0').filter(Boolean);

/**
 * Verify that `dir` is the trusted release `v<version>` of pack `id`.
 * -> { ok: true, source, repo, commit } | { ok: false, code, message }
 *
 * `planned` ({ gitDir, indexFile, revision }) verifies a copy of a release the updater has not installed yet: the
 * files `git checkout-index` wrote from `revision` through `indexFile`, with no checkout of their own. Git reads
 * `gitDir` (the repo's store or .git) with that folder as its work tree and that index; step 5 checks
 * `revision` instead of HEAD. Every other step is the same.
 */
// Every git call reads only: no optional index refresh (GIT_OPTIONAL_LOCKS=0), and none of the folder's own
// fsmonitor or untracked-cache settings. `git status` is not used at all: it can run the repository's clean
// filters. Step 6 compares paths and hashes file bytes with --no-filters instead.
const READ_ONLY = ['-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false'];
const MAIN_REFS = ['refs/dodd/release-check/main', 'refs/remotes/origin/main']; // releases.mjs releaseTagState, for a checkout with an origin

export function verifyRelease({ dir, id, version, sources = TRUSTED_SOURCES, exec = defaultExec, planned = null }) {
  const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0', ...(planned && { GIT_DIR: planned.gitDir, GIT_WORK_TREE: dir, GIT_INDEX_FILE: planned.indexFile }) };
  const git = (args, input) => exec('git', [...READ_ONLY, '-C', dir, ...args], { env, ...(input === undefined ? {} : { input }) });
  const tryGit = (...args) => {
    try {
      return String(git(args)).trim();
    } catch {
      return null;
    }
  };
  if (typeof version !== 'string' || !SEMVER.test(version)) return fail('manifest-mismatch', `version ${JSON.stringify(version)} is not x.y.z`);

  // 1. The folder is the top of a checkout (a pack inside a larger repository is not a release of it).
  // Read HEAD in the same rev-parse when not in planned mode (falls back when HEAD is unborn).
  let top = null;
  let head = planned ? planned.revision : null;
  if (!planned) {
    const both = tryGit('rev-parse', '--show-toplevel', 'HEAD');
    if (both) {
      const lines = both.split(/\r?\n/);
      if (lines.length >= 2) {
        top = lines[0].trim();
        head = lines[1].trim();
      }
    }
  }
  if (!top) top = tryGit('rev-parse', '--show-toplevel');
  if (!top || !same(top, dir)) return fail('not-a-checkout', 'the pack folder is not the top of a Git checkout');

  // 2. A trusted origin. The raw URL (config, not `remote get-url`, which applies insteadOf) is never echoed.
  const url = tryGit('config', '--get-all', 'remote.origin.url');
  if (!url) return fail('no-origin', 'the checkout has no origin remote');
  if (url.includes('\n')) return fail('untrusted-origin', 'the checkout has more than one origin address');
  const origin = trustedOrigin(url, { sources, exec });
  if (!origin.ok) return fail('untrusted-origin', `origin is ${origin.where}, which is not a trusted source (${Object.values(sources).map((s) => `${s.host}/${s.owner}${s.repo ? `/${s.repo}` : ''}`).join(', ') || 'none'})`);

  // 3 & 4. Resolve the tag and main refs in one git call.
  const tag = `v${version}`;
  const tagRef = `refs/tags/${tag}`;
  const refMap = new Map();
  const refOut = tryGit('for-each-ref', '--format=%(refname)%09%(objectname)%09%(*objectname)%09%(objecttype)%09%(*objecttype)', tagRef, ...MAIN_REFS);
  if (refOut) {
    for (const line of refOut.split(/\r?\n/)) {
      if (!line) continue;
      const [refname, oid, peeled, type, peeledType] = line.split('\t');
      const commitOid = type === 'commit' ? oid : (type === 'tag' && peeledType === 'commit' ? peeled : null);
      if (commitOid) refMap.set(refname, commitOid);
    }
  }
  const commit = refMap.get(tagRef) ?? null;
  if (!commit) return fail('tag-missing', `tag ${tag} does not exist in the checkout`);

  // 4. On origin's main.
  const main = MAIN_REFS.find((r) => refMap.has(r));
  if (!main) return fail('tag-not-on-main', `origin's main has not been fetched, so ${tag} cannot be checked: fetch origin main`);
  if (commit !== refMap.get(main) && tryGit('merge-base', '--is-ancestor', commit, main) === null) return fail('tag-not-on-main', `${tag} is not on origin's main (a release tag must point at a commit on main)`);

  // 5. HEAD (the planned revision, for a planned copy) is the tag.
  if (head !== commit) return fail('head-not-at-tag', `the checkout is at ${head ? head.slice(0, 12) : 'no commit'}, not at ${tag} (${commit.slice(0, 12)})`);

  // 6. The folder holds exactly the tag's files and bytes. (a) The index lists the tag's paths and no other.
  // (b) No other file is there, ignored ones included, except the root node_modules/ the install step makes.
  // (c) Every file of the tag hashes, without filters, to the tag's blob: an edit or a CRLF checkout differs.
  let tree;
  let tracked;
  let others;
  try {
    tree = zlist(git(['ls-tree', '-r', '-z', commit])).map((l) => {
      const [meta, p] = l.split('\t');
      const [mode, type, oid] = meta.split(' ');
      return { mode, type, oid, path: p };
    });
    const listed = zlist(git(['ls-files', '-z', '-t', '--cached', '--others', '--directory', '--no-empty-directory']));
    tracked = [];
    others = [];
    for (const entry of listed) {
      if (entry.startsWith('? ')) others.push(entry.slice(2));
      else tracked.push(entry.slice(2));
    }
  } catch {
    return fail('tree-dirty', `cannot list the files of the folder or of ${tag}`);
  }
  const inTag = new Set(tree.map((x) => x.path));
  const extra = [
    ...tracked.filter((p) => !inTag.has(p)),
    ...others.filter((p) => p !== 'node_modules/' && !p.startsWith('node_modules/')),
  ];
  if (extra.length) return fail('tree-dirty', `the folder has files that are not in ${tag}: ${extra.slice(0, 5).join(', ')}${extra.length > 5 ? ` and ${extra.length - 5} more` : ''}`);
  tree = tree.filter((x) => x.type === 'blob' && x.mode !== '120000');
  const cachedManifestFiles = new Set(['dodd.pack.yaml', 'package.json']);
  const verifiedBuffers = new Map();
  if (tree.length) {
    const hashAlgo = tree[0].oid.length === 40 ? 'sha1' : tree[0].oid.length === 64 ? 'sha256' : null;
    if (hashAlgo) {
      const changed = [];
      for (const x of tree) {
        const full = path.join(dir, x.path);
        let st;
        let buf;
        try {
          st = fs.lstatSync(full);
          if (!st.isFile()) return fail('tree-dirty', `a file of ${tag} is missing from the folder or cannot be read`);
          buf = fs.readFileSync(full);
        } catch {
          return fail('tree-dirty', `a file of ${tag} is missing from the folder or cannot be read`);
        }
        const oid = crypto.createHash(hashAlgo).update(`blob ${buf.length}\0`).update(buf).digest('hex');
        if (oid !== x.oid) changed.push(x.path);
        else if (cachedManifestFiles.has(x.path)) verifiedBuffers.set(x.path, buf);
      }
      if (changed.length) return fail('tree-dirty', `bytes differ from ${tag} (line endings or edits): ${changed.slice(0, 5).join(', ')}${changed.length > 5 ? ` and ${changed.length - 5} more` : ''}; check the release out with core.autocrlf=false`);
    } else {
      let hashes;
      try {
        hashes = String(git(['hash-object', '--no-filters', '--stdin-paths'], tree.map((x) => x.path).join('\n') + '\n')).split(/\r?\n/).filter(Boolean);
      } catch {
        return fail('tree-dirty', `a file of ${tag} is missing from the folder or cannot be read`);
      }
      const changed = tree.filter((x, i) => hashes[i] !== x.oid).map((x) => x.path);
      if (changed.length) return fail('tree-dirty', `bytes differ from ${tag} (line endings or edits): ${changed.slice(0, 5).join(', ')}${changed.length > 5 ? ` and ${changed.length - 5} more` : ''}; check the release out with core.autocrlf=false`);
    }
  }

  // 7. The manifest at the tag (parsed directly from the hashed buffer verified in step 6, never re-read from disk).
  const readAtTag = (rel) => {
    if (!inTag.has(rel)) return null;
    if (verifiedBuffers.has(rel)) return verifiedBuffers.get(rel).toString('utf8');
    return tryGit('show', `${commit}:${rel}`);
  };
  const shown = readAtTag('dodd.pack.yaml');
  if (shown === null) return fail('manifest-mismatch', `${tag} has no dodd.pack.yaml`);
  const parsed = parsePackManifest(shown);
  if (!parsed.ok) return fail('manifest-mismatch', `dodd.pack.yaml at ${tag} is not a valid dodd.pack/1 manifest: ${parsed.errors.slice(0, 2).map((e) => `${e.path}: ${e.message}`).join('; ')}`);
  const m = parsed.manifest;
  if (m.id !== id) return fail('manifest-mismatch', `dodd.pack.yaml at ${tag} declares id '${m.id}', not '${id}'`);
  if (m.version !== version) return fail('manifest-mismatch', `dodd.pack.yaml at ${tag} declares version ${m.version}, not ${version}`);
  if (m.artifact) return fail('manifest-mismatch', `dodd.pack.yaml at ${tag} has an artifact key, which an installed identity can never match: remove it`);
  let pkg = null;
  try {
    const pkgText = readAtTag('package.json');
    if (pkgText === null) throw new Error('missing');
    pkg = JSON.parse(pkgText);
  } catch {
    return fail('manifest-mismatch', `${tag} has no readable package.json`);
  }
  if (pkg?.version !== version) return fail('manifest-mismatch', `package.json at ${tag} says version ${JSON.stringify(pkg?.version)}, not ${version}`);

  return { ok: true, source: origin.source, repo: origin.repo, commit };
}

/**
 * Where the checkout in `dir` says it is from: trustedOrigin's answer, or null when the folder is not the top of a
 * Git checkout or has no origin. It says nothing about the files; only verifyRelease compares those.
 */
export function checkoutOrigin(dir, { sources = TRUSTED_SOURCES, exec = defaultExec } = {}) {
  const git = (...args) => { try { return String(exec('git', [...READ_ONLY, '-C', dir, ...args], { env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } })).trim(); } catch { return null; } };
  const top = git('rev-parse', '--show-toplevel');
  const url = top && same(top, dir) ? git('config', '--get', 'remote.origin.url') : null;
  return url ? trustedOrigin(url, { sources, exec }) : null;
}
