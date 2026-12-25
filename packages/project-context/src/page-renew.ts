// A project's own page, made anew by the script that its entry `renew` in project.yaml names (docs/project-hub.md,
// "Pages that Dodd renews"). Only what the owner approved runs, one run for a page at a time in every process of Dodd, and a
// run that fails leaves the page as it was. When a page is renewed is the owner's setting, in .dodd/machine.yaml, which an
// agent may not write.
import fs from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { stripVTControlCharacters } from "node:util";
import { effectiveDigest, pageKey, readActivation, START, workingGroup, type CapturedGroup } from "@dodd/activation";
import { spawnCapture, type SpawnResult } from "@dodd/claude-runner";
import { writeFileAtomic } from "@dodd/core-lib/fs-atomic";
import { pruneTombstones, readLock, releaseLock, takeLock, type LockHolder } from "@dodd/core-lib/locks";
import { maskSecrets } from "@dodd/core-lib/mask-secrets";
import { ProjectRegistryError, readMachineRegistry, writeMachineRegistry, type ManifestRecord } from "@dodd/core-lib/project-identity";
import { redactLocal } from "@dodd/core-lib/redact-local";
import { ProjectFileError, projectPath, readProjectFile, readProjectRecord } from "./project-files.ts";

export const PAGE_LIMIT_MS = 2 * 60_000;
/** As much of the script's output is kept: its end, where an error stands. */
export const OUTPUT_MAX = 4000;
/** So much of each stream is read. */
const STREAM_MAX = 64 * 1024;
/** The page as it was is kept beside the run up to this size. */
const PAGE_MAX = 16 * 1024 * 1024;

// ---- The setting

export type Every = "refresh" | "never";
export interface PageSetting { every: Every; /** It can't be used, and why. The page is not renewed then. */ problem?: string }
const isEvery = (v: unknown): v is Every => v === "refresh" || v === "never";
const fieldOf = (of: unknown, name: string): unknown => (typeof of === "object" && of !== null && Object.hasOwn(of, name) ? (of as Record<string, unknown>)[name] : undefined);

function settingIn(registry: Record<string, unknown>, key: string, id: string): PageSetting {
  const own = fieldOf(registry.pages, key), every = fieldOf(own, id);
  const damaged = (registry.pages !== undefined && typeof registry.pages !== "object") || (own !== undefined && typeof own !== "object");
  if (every === undefined && !damaged) return { every: "refresh" };
  return isEvery(every) ? { every } : { every: "never", problem: `What .dodd/machine.yaml says about this page (pages, ${key}, ${id}) can't be used, so it isn't renewed.` };
}
export function pageSetting(workspaceRoot: string, key: string, id: string): PageSetting {
  try { return settingIn(readMachineRegistry(workspaceRoot).registry, key, id); }
  catch { return { every: "never", problem: ".dodd/machine.yaml can't be read, so this page isn't renewed." }; }
}

/** `was`: what the page showed, null for one that couldn't be used. Another writer's choice is never replaced unseen. */
export function setPageSetting(workspaceRoot: string, key: string, id: string, every: Every, was: Every | null): void {
  const { registry, revision } = readMachineRegistry(workspaceRoot), now = settingIn(registry, key, id);
  if ((now.problem ? null : now.every) !== was) throw new ProjectRegistryError("conflict", "The setting was changed meanwhile.", "stale");
  const objectOf = (v: unknown) => (typeof v === "object" && v !== null && !Array.isArray(v) ? v : {});
  const pages = { ...objectOf(registry.pages), [key]: { ...objectOf(fieldOf(registry.pages, key)), [id]: every } };
  writeMachineRegistry(workspaceRoot, { ...registry, pages }, revision, [{ pages: { [key]: { [id]: every } } }]);
}

// ---- What is approved

export type Approval = "ok" | "new" | "changed" | "invalid" | "paused";
interface Start { approval: Approval; problem?: string; group?: CapturedGroup }
/** null: the page names no script. */
function startOf(workspaceRoot: string, group: string): Start | null {
  let working: CapturedGroup | null;
  try { working = workingGroup(workspaceRoot, group); } catch { return { approval: "invalid", problem: "changing" }; }
  if (!working) return null;
  if (working.problem) return { approval: "invalid", problem: working.problem };
  const state = readActivation(workspaceRoot);
  if (state.status !== "ok") return { approval: "paused" };
  const digest = effectiveDigest(state.state.groups[group]);
  return digest === working.digest ? { approval: "ok", group: working } : { approval: digest ? "changed" : "new" };
}

// ---- What the last run left

/** `at`: when it ended. `why`: what went wrong, in a sentence. `renewedAt`: of the last run that made the page. */
export interface PageRun { at: string; ok: boolean; why?: string; output: string; renewedAt: string | null }
export interface PageRenewal extends PageSetting { group: string; approval: Approval; problemCode?: string; last: PageRun | null }

const stateOf = (workspaceRoot: string, key: string, id: string) => path.join(workspaceRoot, ".dodd", "pages", key, id);
function lastRun(at: string): PageRun | null {
  try {
    const run = JSON.parse(fs.readFileSync(`${at}.json`, "utf8")) as PageRun;
    return !Number.isNaN(Date.parse(run.at)) && typeof run.ok === "boolean" && typeof run.output === "string" ? run : null;
  } catch { return null; }
}

/** What the page and Settings say of one page; null: it names no script. Only reads. */
export function pageRenewal(workspaceRoot: string, record: ManifestRecord, id: string): PageRenewal | null {
  const { key, ui } = record.manifest;
  if (!ui?.nav?.find((n) => n.id === id)?.renew) return null;
  const group = pageKey(key, id), start = startOf(workspaceRoot, group);
  return start && { ...pageSetting(workspaceRoot, key, id), group, approval: start.approval, problemCode: start.problem, last: lastRun(stateOf(workspaceRoot, key, id)) };
}

// ---- The run

export class PageRefused extends Error {
  constructor(readonly code: "missing" | "never" | "not-approved", message: string) { super(message); }
}
export interface RenewOptions { workspaceRoot: string; coreRoot: string; key: string; id: string; signal?: AbortSignal; limitMs?: number }

const running = (holder: LockHolder, limitMs: number) => {
  if (!("pid" in holder) || typeof holder.pid !== "number") return false;
  if (Date.now() - Number(holder.at) > limitMs + 60_000) return false; // another program has the number now
  try { process.kill(holder.pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code !== "ESRCH"; }
};

/** Runs the page's script, or waits for the run that is under way and gives its result. */
export async function renewPage(options: RenewOptions): Promise<PageRun> {
  const { workspaceRoot, key, id, limitMs = PAGE_LIMIT_MS } = options;
  const read = readProjectRecord(workspaceRoot, key);
  const page = read.status === "ok" ? read.record.manifest.ui?.nav?.find((n) => n.id === id) : undefined;
  if (read.status !== "ok" || !page?.renew) throw new PageRefused("missing", "This page names no script that makes it.");
  const at = stateOf(workspaceRoot, key, id), lock = `${at}.lock`, asked = Date.now();
  for (;;) {
    if (takeLock(lock, { pid: process.pid, at: Date.now() }, { isStale: (holder) => !running(holder, limitMs) }).ok) break;
    while (readLock(lock)) {
      if (Date.now() - asked > limitMs + 60_000) throw new Error("another run of this page doesn't end");
      await delay(100);
    }
    const other = lastRun(at);
    if (other && Date.parse(other.at) >= asked) return other;
  }
  try {
    const setting = pageSetting(workspaceRoot, key, id);
    if (setting.every === "never") throw new PageRefused("never", setting.problem ?? "This page is set to be renewed never.");
    // Read under the lock: what is compared with the approval here is what the guard lets run.
    const start = startOf(workspaceRoot, pageKey(key, id));
    if (start?.approval !== "ok") throw new PageRefused("not-approved", "The page's script waits for your approval, so it was not run.");
    const run = await runScript(options, path.join(fs.realpathSync(workspaceRoot), read.record.directory), page.path, start.group!, at);
    writeFileAtomic(`${at}.json`, `${JSON.stringify(run, null, 2)}\n`, "utf8", 0o600);
    fs.rmSync(`${at}.before`, { force: true });
    return run;
  } finally {
    releaseLock(lock);
    pruneTombstones(path.dirname(lock), 60_000);
  }
}

/** Why a file can't be the whole page, or null. A page may be only a part of a document: then nothing says where it ends. */
function notWhole(bytes: Buffer): string | null {
  const text = bytes.toString("utf8");
  if (!text.trim()) return "The script left the page empty.";
  return /<html[\s>]/i.test(text) && !/<\/html\s*>/i.test(text) ? "The script wrote only a part of the page: its end (</html>) is missing." : null;
}

const UNREADABLE: Partial<Record<ProjectFileError["code"], string>> = { linked: "The page's path runs through a link.", outside: "The page's path leaves the project folder.", "too-large": "The page is over 16 MB.", missing: "The script ended, but there is no page." };
const unreadable = (error: unknown) => (error instanceof ProjectFileError ? UNREADABLE[error.code] : undefined) ?? "The page's file can't be read.";

async function runScript({ workspaceRoot, coreRoot, signal, limitMs = PAGE_LIMIT_MS }: RenewOptions, dir: string, page: string, { members = [] }: CapturedGroup, at: string): Promise<PageRun> {
  const root = fs.realpathSync(workspaceRoot);
  const ended = (why: string | null, output = ""): PageRun => {
    const now = new Date().toISOString();
    return { at: now, ok: !why, ...(why ? { why } : {}), output, renewedAt: why ? lastRun(at)?.renewedAt ?? null : now };
  };
  type Read = ReturnType<typeof readProjectFile>;
  let there: Read | null = null;
  try { there = readProjectFile(dir, page, PAGE_MAX); }
  catch (error) { if (!(error instanceof ProjectFileError) || error.code !== "missing") return ended(unreadable(error)); }
  // On disk before the script starts: it writes over the only copy. One that is still there is of a run that was cut off.
  let before = there;
  if (!there || notWhole(there.bytes)) {
    try { before = { bytes: fs.readFileSync(`${at}.before`), modifiedAt: fs.statSync(`${at}.before`).mtime.toISOString() }; } catch { /* no run was cut off */ }
  }
  if (before) writeFileAtomic(`${at}.before`, before.bytes, "utf8", 0o600);

  const start = JSON.parse(members.find((m) => m.path === START)!.buf!.toString("utf8")) as { script: string; arguments: string[] };
  const files = members.filter((m) => m.path !== START).map((m) => [pathToFileURL(path.join(root, m.path)).href, m.sha256]);
  const guard = pathToFileURL(path.join(coreRoot, "packages", "project-context", "src", "page-guard.mjs"));
  guard.searchParams.set("files", Buffer.from(JSON.stringify(files)).toString("base64url"));
  const result = await spawnCapture(process.execPath, ["--import", guard.href, path.join(root, start.script), ...start.arguments], { cwd: root, timeoutMs: limitMs, signal, maxOutput: STREAM_MAX });
  const output = shownOutput(result, root);

  let why = whyFailed(result, root, limitMs);
  let after: Read | null = null;
  try { after = readProjectFile(dir, page, PAGE_MAX); } catch (error) { why ??= unreadable(error); }
  if (after) why ??= notWhole(after.bytes) ?? (there && Date.parse(after.modifiedAt) <= Date.parse(there.modifiedAt) ? "The script ended, but didn't write the page." : null);
  if (why) putBack(dir, page, before, after);
  return ended(why, output);
}

/** After a run that failed the page is what it was before, or isn't there. */
function putBack(dir: string, page: string, before: { bytes: Buffer; modifiedAt: string } | null, after: { bytes: Buffer } | null) {
  let file: string;
  try { file = projectPath(dir, page, false); } catch { return; } // it is a link now: nothing is written through it
  if (before && !after?.bytes.equals(before.bytes)) writeFileAtomic(file, before.bytes);
  if (before) fs.utimesSync(file, new Date(), new Date(before.modifiedAt));
  else fs.rmSync(file, { force: true });
}

function whyFailed({ timedOut, cancelled, cleanupError, spawnError, exitCode, stderr }: SpawnResult, root: string, limitMs: number): string | null {
  if (cancelled) return "Dodd was stopped during the run.";
  if (timedOut) return `The script took longer than ${limitMs === PAGE_LIMIT_MS ? "2 minutes" : `${limitMs} ms`}, so it was ended.`;
  if (cleanupError || spawnError || exitCode === null) return "The script couldn't be started, or not ended for certain.";
  if (exitCode === 0) return null;
  const other = /\[dodd:not-approved\] ([a-z]+:\S*)/.exec(stderr)?.[1];
  if (!other) return `The script failed (exit code ${exitCode}).`;
  const base = `${pathToFileURL(root).href}/`;
  return `The script uses ${other.startsWith(base) ? decodeURI(other.slice(base.length)) : "a file outside the workspace"}, which isn't approved with it. It has to stand under “files” in project.yaml.`;
}

/** The end of what the script printed, masked before it is cut or kept. Of a stream that was cut already the first line goes: half a secret isn't known as one. */
function shownOutput({ stdout, stderr }: SpawnResult, root: string): string {
  const whole = (s: string) => (s.length < STREAM_MAX ? s : s.includes("\n") ? s.slice(s.indexOf("\n") + 1) : "");
  const text = [stdout, stderr].map((s) => whole(s).trim()).filter(Boolean).join("\n").replace(/file:\S*page-guard\.mjs\?files=[\w-]+/g, "page-guard.mjs");
  // eslint-disable-next-line no-control-regex -- what is not text goes, and what turns the direction of a text
  const plain = stripVTControlCharacters(text).replace(/\r\n?/g, "\n").replace(/[\x00-\x08\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, "");
  const shown = redactLocal(maskSecrets(plain), { roots: [[root, "<workspace>"]] });
  return shown.length > OUTPUT_MAX ? `…${shown.slice(-OUTPUT_MAX)}` : shown;
}
