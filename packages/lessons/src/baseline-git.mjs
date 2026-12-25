// The first lesson approval on a machine (docs/lessons.md, "Approving lesson
// changes"): with no approval state no lesson is served, until a person approves
// the current set once on the dashboard ("Approve current lessons"), which is also
// the recovery after the state was damaged or lost. Lessons are approved as
// committed at git HEAD (or as their current files in a workspace without git);
// uncommitted lessons stay pending. Doctor only reports. Not imported by
// the hooks: it runs git.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "../../core-lib/src/child-process.mjs";
import { APPROVAL_TEXT_MAX, ActivationError, activationRecord, createBaseline, currentLesson, readActivationState, recordDigest } from "./activation.mjs";
import { ID_RE, LESSONS_DIR, parseFrontmatter, validateLesson } from "./store.mjs";

const git = (ws, args, input) => spawnSync("git", ["-C", ws, ...args], { input, encoding: input === undefined ? "utf8" : undefined, maxBuffer: 64 * 1024 * 1024, windowsHide: true });

/** Lesson folder names (templates, starting with "_", left out). */
export function lessonNames(ws) {
  try {
    return fs.readdirSync(path.join(ws, LESSONS_DIR), { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith("_")).map((d) => d.name).sort();
  } catch {
    return [];
  }
}

/** The workspace's path inside its git checkout ("" at the top), or null when it is not one with a commit. */
export function gitPrefix(ws) {
  const r = git(ws, ["rev-parse", "--show-prefix"]);
  if (r.status !== 0) return null;
  const head = git(ws, ["rev-parse", "--verify", "--quiet", "HEAD"]);
  return head.status === 0 ? r.stdout.trim() : null;
}

/** Each lesson's README.md text in HEAD (one `git cat-file --batch`), by lesson id. */
export function committedTexts(ws, prefix, names) {
  const out = new Map();
  if (!names.length) return out;
  const specs = names.map((n) => `HEAD:${prefix}${LESSONS_DIR.split(path.sep).join("/")}/${n}/README.md`);
  const r = git(ws, ["cat-file", "--batch"], Buffer.from(specs.join("\n") + "\n"));
  if (r.status !== 0) throw new Error(`git cat-file failed: ${String(r.stderr).trim()}`);
  const buf = r.stdout;
  let at = 0;
  for (const name of names) {
    const nl = buf.indexOf(0x0a, at);
    const header = buf.subarray(at, nl).toString("utf8");
    at = nl + 1;
    const m = /^[0-9a-f]+ (\w+) (\d+)$/.exec(header);
    if (!m) continue; // "<spec> missing": not committed
    const size = Number(m[2]);
    if (m[1] === "blob") out.set(name, buf.subarray(at, at + size).toString("utf8"));
    at += size + 1;
  }
  return out;
}

/**
 * What "Approve current lessons" would approve, without writing:
 *   source     "head" (approved as committed at git HEAD) or "files" (no git: the current files)
 *   approve    [{ id, title, digest, uncommitted }]: approved as given; `uncommitted` when the
 *              working file has other activation fields (that change then waits)
 *   notInGit   lesson ids with no committed version and nothing else against them: they stay pending (not injected)
 *   tooLarge   over APPROVAL_TEXT_MAX: withheld until shortened
 *   invalid    the version to approve does not validate: it stays pending
 * `texts` (not for display) holds the texts that would be approved.
 */
export function currentSetPreview(ws) {
  const names = lessonNames(ws).filter((n) => ID_RE.test(n));
  const prefix = gitPrefix(ws);
  const source = prefix === null ? "files" : "head";
  const committed = prefix === null ? null : committedTexts(ws, prefix, names);
  const out = { source, approve: [], notInGit: [], tooLarge: [], invalid: [], texts: new Map() };
  for (const name of names) {
    const cur = currentLesson(ws, name);
    if (!cur.exists) continue;
    const approved = source === "head" ? committed.get(name) : cur.text;
    // One without a committed version is judged by its file: what can't be approved is not said to wait for a commit.
    const text = typeof approved === "string" ? approved : cur.text;
    if (text.length > APPROVAL_TEXT_MAX) {
      out.tooLarge.push(name);
      continue;
    }
    const fm = parseFrontmatter(text);
    if (!fm || validateLesson(fm, name).errors.length) {
      out.invalid.push(name);
      continue;
    }
    if (typeof approved !== "string") {
      out.notInGit.push(name);
      continue;
    }
    const record = activationRecord(fm);
    const digest = recordDigest(record);
    out.texts.set(name, text);
    out.approve.push({ id: name, title: record.title, digest, uncommitted: cur.digest !== digest });
  }
  return out;
}

/** One line for doctor and the CLI: what the first approval would do. */
export const previewCounts = (p) =>
  `${p.approve.length} would be approved as ${p.source === "head" ? "committed in git HEAD" : "their current files (no git)"}` +
  `${p.approve.filter((a) => a.uncommitted).length ? ` (${p.approve.filter((a) => a.uncommitted).length} with an uncommitted change that then waits)` : ""}, ` +
  `${p.notInGit.length} not in git (stay pending), ${p.tooLarge.length} too large, ${p.invalid.length} not valid`;

/**
 * The dashboard's "Approve current lessons" (a person's click): approve exactly the
 * set the page showed (`expected`: { id: digest }), as committed at HEAD (or as the
 * current files without git). Only when there is no approval state, or it is
 * damaged (kept beside the new file). A set that changed since the page was loaded
 * is refused (stale) and nothing is written.
 */
export function approveCurrentLessons(ws, { expected, now = new Date() } = {}) {
  if (!expected || typeof expected !== "object" || Array.isArray(expected)) throw new ActivationError("stale", "The approved set is missing; reload the page.");
  const state = readActivationState(ws);
  if (state.status === "ok") throw new ActivationError("exists", "Lessons are already approved on this machine: approve changes one by one in Review.");
  const preview = currentSetPreview(ws);
  const r = createBaseline(ws, (name) => preview.texts.get(name) ?? null, { now, replaceDamaged: true, expected });
  return { ...r, source: preview.source, counts: previewCounts(preview) };
}
