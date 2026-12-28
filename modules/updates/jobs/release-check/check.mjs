#!/usr/bin/env node
// release-check: fetch the release tags of the core and the workspace's packs, and
// write what this install could update to (.dodd/cache/updates/release-check.json).
// A core installed from a release artifact lists GitHub Releases with this platform's
// artifact instead (one API page; the newest one above it checked to be on main).
// It also fetches each repo's release branch (stage, else the default branch) and
// records what that branch has that no release has yet: the merged PRs waiting
// for a release, and a release prepared but not finished.
//
//   DODD_HOME=<workspace> node check.mjs
//
// Refs only: the tags (git fetch --tags), and the branch into a private ref
// (refs/dodd/release-check/<branch>, lib/releases.mjs). No branch moves, no
// install, nothing a running dashboard holds. A repo that cannot be fetched is
// recorded with its error and the others still run; the job fails only when every
// tag fetch failed. A branch fetch that fails is recorded on its own
// (unreleasedError) and never fails the job.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { stateDirOf } from "../../../../ops/scripts/lib/legacy-names.mjs";
import { yamlLib } from "../../../../ops/scripts/lib/migrations.mjs";
import { artifactRepoState, compareUrl, fetchReleaseBranch, fetchTags, packRepos, releaseSource, repoState, unreleasedChanges } from "../../../../ops/scripts/lib/releases.mjs";

const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const WS = process.env.DODD_HOME;
if (!WS || !fs.existsSync(path.join(WS, "content"))) {
  console.error("release-check: DODD_HOME is not a workspace");
  process.exit(2);
}

/** What the release branch has since the newest release, or why it could not be read. */
function onBranch(dir, latest) {
  const b = fetchReleaseBranch(dir);
  if (!b.ok) return { unreleased: null, unreleasedError: b.error };
  let u;
  try {
    u = unreleasedChanges(dir, { ref: b.ref, branch: b.branch, latest });
  } catch (e) {
    return { unreleased: null, unreleasedError: `${b.branch} was fetched, but ${e.message}` };
  }
  return u ? { unreleased: { ...u, url: compareUrl(dir, u.base, u.branch) }, unreleasedError: null } : { unreleased: null, unreleasedError: `${b.branch} was fetched but cannot be read` };
}

let packs;
try {
  packs = packRepos(WS, yamlLib(CORE));
} catch (e) {
  // The last check's answer stays: one without the packs would read as "no packs".
  console.error(`release-check: ${e.message}`);
  process.exit(1);
}
const repos = [{ kind: "core", name: "dodd-core", dir: CORE }, ...packs.map((p) => ({ kind: "pack", ...p }))];
const results = [];
for (const r of repos) {
  // A core installed from a release artifact has no tags or branch to fetch: its releases are the
  // GitHub Releases that carry this platform's artifact (lib/releases.mjs releaseSource).
  if (r.kind === "core" && releaseSource(r.dir) === "artifact") {
    const st = await artifactRepoState(r.dir, { name: r.name });
    results.push({ kind: r.kind, name: r.name, source: "artifact", current: st.current, latest: st.latest, newer: st.newer, rejected: st.rejected, atTag: st.atTag, fetchError: st.fetchError, unreleased: null, unreleasedError: null });
    continue;
  }
  results.push(gitResult(r));
}

function gitResult(r) {
  const f = fetchTags(r.dir);
  const st = repoState(r.dir, { name: r.name });
  return { kind: r.kind, name: r.name, source: "git", current: st.current, latest: st.latest, newer: st.newer, rejected: st.rejected, atTag: st.atTag, fetchError: !f.ok ? f.error : st.tagsUnread ? "git could not list its release tags" : null, ...onBranch(r.dir, st.latest) };
}

const out = path.join(stateDirOf(WS), "cache", "updates", "release-check.json");
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify({ checkedAt: new Date().toISOString(), repos: results }, null, 2) + "\n");

const branchLine = (r) => {
  if (r.unreleasedError) return `, ${r.unreleasedError}`;
  const u = r.unreleased;
  if (!u) return "";
  const since = u.base ? ` since v${u.base}` : "";
  const prepared = u.prepared ? `, release ${u.prepared} prepared` : "";
  return u.count ? `; ${u.count} change(s) on ${u.branch}${since}${prepared}` : `; nothing new on ${u.branch}${prepared}`;
};
for (const r of results) {
  console.log(`${r.name}: ${r.current ?? "?"}${r.newer.length ? ` -> ${r.latest} is out` : r.fetchError ? "" : ", up to date"}${r.fetchError ? ` (fetch failed: ${r.fetchError})` : ""}${r.rejected?.length ? ` (ignored, not on main: ${r.rejected.map((t) => `v${t.version}`).join(", ")})` : ""}${branchLine(r)}`);
}
if (results.every((r) => r.fetchError)) {
  console.error("release-check: no repo could be fetched");
  process.exit(1);
}
