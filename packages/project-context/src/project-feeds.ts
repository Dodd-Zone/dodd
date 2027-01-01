// Feeds and triggers for project pages (gh-contract 4.8). The owner configures them on
// this machine only, in .dodd/machine.yaml under providers.http; a tracked file can never
// make the server call a URL or name a credential (D21). A feed is a GET whose JSON value
// is cached under .dodd/cache/project-feeds/ (a rebuildable cache, D26). A trigger is a
// POST that needs the owner's confirm click every time (D20).
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { WITHHELD } from "@dodd/core-lib/child-process";
import { writeFileAtomic } from "@dodd/core-lib/fs-atomic";
import { readMachineRegistry } from "@dodd/core-lib/project-identity";
import { projectFolder, readProjectFile, ProjectFileError } from "./project-files.ts";

export const FEED_MAX_BYTES = 256 * 1024;
export const TRIGGER_MAX_BYTES = 16 * 1024;
export const WIDGET_FILE_MAX_BYTES = 64 * 1024;
const MAX_TIMEOUT_MS = 10_000;
const NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
const HEADER = /^[A-Za-z0-9-]{1,64}$/;
const ENV = /^[A-Z_][A-Z0-9_]{0,127}$/;

export interface HttpProvider {
  name: string;
  kind: "feed" | "trigger";
  url: URL;
  projects: string[];
  timeoutMs: number;
  refreshSec: number;
  /** Trigger only: what the owner is told the request does. */
  effect?: string;
  /** Header name to the environment variable that holds its value. Never the value. */
  headers: Record<string, string>;
}
export type ProviderProblem = { name: string; problem: string };

const isLoopback = (host: string) => host === "127.0.0.1" || host === "localhost" || host === "[::1]" || host === "::1";

/** Parse one providers.http entry. A bad entry is a problem, never a partial provider. */
export function parseProvider(name: string, raw: unknown): HttpProvider | ProviderProblem {
  const bad = (problem: string) => ({ name, problem });
  if (!NAME.test(name)) return bad("bad-name");
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return bad("not-a-mapping");
  const e = raw as Record<string, unknown>;
  const known = new Set(["kind", "url", "projects", "timeoutMs", "refreshSec", "effect", "headers", "allowLoopback"]);
  if (Object.keys(e).some((k) => !known.has(k))) return bad("unknown-key");
  if (e.kind !== "feed" && e.kind !== "trigger") return bad("bad-kind");
  let url: URL;
  try { url = new URL(String(e.url)); } catch { return bad("bad-url"); }
  if (url.username || url.password) return bad("bad-url");
  if (url.protocol === "http:") { if (!(isLoopback(url.hostname) && e.allowLoopback === true)) return bad("http-not-allowed"); }
  else if (url.protocol !== "https:") return bad("bad-url");
  if (!Array.isArray(e.projects) || !e.projects.length || !e.projects.every((p) => typeof p === "string" && /^[A-Z][A-Z0-9]{1,9}$/.test(p))) return bad("bad-projects");
  const timeoutMs = e.timeoutMs === undefined ? 5000 : Number(e.timeoutMs);
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > MAX_TIMEOUT_MS) return bad("bad-timeout");
  const refreshSec = e.refreshSec === undefined ? 60 : Number(e.refreshSec);
  if (!Number.isInteger(refreshSec) || refreshSec < 30 || refreshSec > 86_400) return bad("bad-refresh");
  if (e.kind === "trigger" && (typeof e.effect !== "string" || !e.effect.trim() || e.effect.length > 200)) return bad("effect-required");
  const headers: Record<string, string> = {};
  if (e.headers !== undefined) {
    if (!e.headers || typeof e.headers !== "object" || Array.isArray(e.headers)) return bad("bad-headers");
    for (const [h, v] of Object.entries(e.headers as Record<string, unknown>)) {
      const env = v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === 1 ? (v as { env?: unknown }).env : undefined;
      if (!HEADER.test(h) || typeof env !== "string" || !ENV.test(env)) return bad("bad-headers");
      headers[h] = env;
    }
  }
  return { name, kind: e.kind, url, projects: [...new Set(e.projects as string[])], timeoutMs, refreshSec, ...(e.kind === "trigger" ? { effect: (e.effect as string).trim() } : {}), headers };
}

/** Every providers.http entry on this machine. An unreadable machine file gives none. */
export function httpProviders(workspaceRoot: string): { providers: Map<string, HttpProvider>; problems: ProviderProblem[] } {
  const providers = new Map<string, HttpProvider>(), problems: ProviderProblem[] = [];
  let http: unknown;
  try { http = readMachineRegistry(workspaceRoot).registry.providers?.http; } catch { return { providers, problems: [{ name: "*", problem: "machine-file-invalid" }] }; }
  for (const [name, raw] of Object.entries((http as Record<string, unknown>) ?? {})) {
    const parsed = parseProvider(name, raw);
    if ("problem" in parsed) problems.push(parsed); else providers.set(name, parsed);
  }
  return { providers, problems };
}

/** The provider of this kind configured for this project, or null (removed, renamed, scoped elsewhere, invalid). */
export function providerFor(workspaceRoot: string, project: string, kind: HttpProvider["kind"], name: string): HttpProvider | null {
  const p = httpProviders(workspaceRoot).providers.get(name);
  return p && p.kind === kind && p.projects.includes(project) ? p : null;
}

/** The headers, or why there are none. A variable that this Dodd kept back at its start, because no feed named it yet, comes with the next start. */
function headersOf(provider: HttpProvider): Record<string, string> | string {
  const out: Record<string, string> = {};
  const keptBack = (process.env[WITHHELD] ?? "").toUpperCase().split(",");
  for (const [h, env] of Object.entries(provider.headers)) {
    const value = process.env[env];
    if (!value) return keptBack.includes(env.toUpperCase()) ? "restart-dodd-for-credential" : "credential-missing";
    out[h] = value;
  }
  return out;
}

/** Where a confirm dialog says the request goes: origin and path, never the query. */
export const destinationOf = (provider: HttpProvider) => `${provider.url.origin}${provider.url.pathname}`;

export type FeedState =
  | { state: "ok"; value: unknown; fetchedAt: string }
  | { state: "pending" }
  | { state: "revoked" }
  | { state: "error"; reason: string };

const cacheFile = (workspaceRoot: string, project: string, name: string) =>
  path.join(workspaceRoot, ".dodd", "cache", "project-feeds", project, `${name}.json`);
// A cached value belongs to the exact URL it came from.
const urlDigest = (provider: HttpProvider) => createHash("sha256").update(provider.url.href).digest("hex");

/** What was kept of the last fetch: its value, or, if it failed, only why. */
type Kept = { value: unknown; fetchedAt: string } | { error: string };
function readCache(workspaceRoot: string, project: string, provider: HttpProvider): Kept | null {
  try {
    const file = cacheFile(workspaceRoot, project, provider.name);
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > FEED_MAX_BYTES * 2) return null;
    const doc = JSON.parse(fs.readFileSync(file, "utf8")) as { url?: string; fetchedAt?: string; value?: unknown; error?: unknown };
    if (doc.url !== urlDigest(provider)) return null;
    if (typeof doc.error === "string" && /^[a-z0-9-]{1,40}$/.test(doc.error)) return { error: doc.error };
    if (typeof doc.fetchedAt !== "string") return null;
    return { value: doc.value, fetchedAt: doc.fetchedAt };
  } catch { return null; }
}
function writeCache(workspaceRoot: string, project: string, provider: HttpProvider, kept: Kept) {
  const file = cacheFile(workspaceRoot, project, provider.name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeFileAtomic(file, JSON.stringify({ url: urlDigest(provider), ...kept }), "utf8", 0o600);
}
function dropCache(workspaceRoot: string, project: string, name: string) {
  // The name can come from a widget in project.yaml: "../x" is a path, never a cache file of ours.
  if (!NAME.test(name)) return;
  try { fs.rmSync(cacheFile(workspaceRoot, project, name), { force: true }); } catch { /* a cache */ }
}

/** The cached value of a feed for this project, or why its last fetch failed; a removed entry is `revoked` with no value, and its
 *  cache is deleted unless `keepCache` (a page view, which writes nothing). */
export function readFeed(workspaceRoot: string, project: string, name: string, options: { keepCache?: boolean } = {}): FeedState {
  const provider = providerFor(workspaceRoot, project, "feed", name);
  // A revoked feed's value is deleted (a cache, not content), so adding the entry back never serves it.
  if (!provider) { if (!options.keepCache) dropCache(workspaceRoot, project, name); return { state: "revoked" }; }
  const cached = readCache(workspaceRoot, project, provider);
  if (!cached) return { state: "pending" };
  return "error" in cached ? { state: "error", reason: cached.error } : { state: "ok", ...cached };
}

async function boundedBody(res: Response, max: number): Promise<Buffer | null> {
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > max) return null;
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    size += chunk.value.byteLength;
    if (size > max) { await reader.cancel(); return null; }
    parts.push(chunk.value);
  }
  return Buffer.concat(parts);
}

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/**
 * Refresh a feed when its cache is older than refreshSec, then return its state. A failed
 * fetch keeps only its reason in place of an older value, so an error never shows stale data.
 */
export async function refreshFeed(workspaceRoot: string, project: string, name: string, options: { fetch?: FetchLike; now?: () => Date; force?: boolean } = {}): Promise<FeedState> {
  const provider = providerFor(workspaceRoot, project, "feed", name);
  if (!provider) { dropCache(workspaceRoot, project, name); return { state: "revoked" }; }
  const now = options.now?.() ?? new Date();
  const cached = readCache(workspaceRoot, project, provider);
  if (cached && "value" in cached && !options.force && now.getTime() - Date.parse(cached.fetchedAt) < provider.refreshSec * 1000) return { state: "ok", ...cached };
  const fail = (reason: string): FeedState => {
    try { writeCache(workspaceRoot, project, provider, { error: reason }); } catch { dropCache(workspaceRoot, project, name); }
    return { state: "error", reason };
  };
  const headers = headersOf(provider);
  if (typeof headers === "string") return fail(headers);
  let res: Response;
  try {
    res = await (options.fetch ?? fetch)(provider.url.href, { method: "GET", redirect: "manual", headers: { accept: "application/json", ...headers }, signal: AbortSignal.timeout(provider.timeoutMs) });
  } catch (error) { return fail((error as Error)?.name === "TimeoutError" ? "timeout" : "unreachable"); }
  if (res.status >= 300 && res.status < 400) return fail("redirect");
  if (!res.ok) return fail(`http-${res.status}`);
  let body: Buffer | null;
  try { body = await boundedBody(res, FEED_MAX_BYTES); } catch (error) { return fail((error as Error)?.name === "TimeoutError" ? "timeout" : "unreachable"); }
  if (!body) return fail("too-large");
  let value: unknown;
  try { value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body)); } catch { return fail("not-json"); }
  const entry = { fetchedAt: now.toISOString(), value };
  try { writeCache(workspaceRoot, project, provider, entry); } catch { /* the value is still returned; the cache rebuilds next time */ }
  return { state: "ok", ...entry };
}

/** Send one trigger. The caller has checked the grant and the owner's confirm click. */
export async function sendTrigger(provider: HttpProvider, body: { project: string; trigger: string; input: unknown }, options: { fetch?: FetchLike } = {}): Promise<{ ok: boolean; status: number | null; reason?: string }> {
  const text = JSON.stringify(body);
  if (Buffer.byteLength(text) > TRIGGER_MAX_BYTES) return { ok: false, status: null, reason: "too-large" };
  const headers = headersOf(provider);
  if (typeof headers === "string") return { ok: false, status: null, reason: headers };
  try {
    const res = await (options.fetch ?? fetch)(provider.url.href, { method: "POST", redirect: "manual", body: text, headers: { "content-type": "application/json", ...headers }, signal: AbortSignal.timeout(provider.timeoutMs) });
    try { await res.body?.cancel(); } catch { /* the answer's body is never read */ }
    if (res.status >= 300 && res.status < 400) return { ok: false, status: res.status, reason: "redirect" };
    return { ok: res.ok, status: res.status };
  } catch (error) { return { ok: false, status: null, reason: (error as Error)?.name === "TimeoutError" ? "timeout" : "unreachable" }; }
}

export interface WidgetConfig { id: string; label: string; source: unknown; refreshSec?: number }
export type WidgetValue = { value: unknown; unit?: string; label?: string; status?: "ok" | "warn" | "danger"; updatedAt: string };
export type WidgetState =
  | { state: "ok"; value: WidgetValue; fetchedAt?: string }
  | { state: "invalid"; reason: string }
  | { state: "missing" }
  | { state: "pending" }
  | { state: "revoked" }
  | { state: "error"; reason: string };

/** A widget value is `{ value, unit?, label?, status?, updatedAt }`; anything else is invalid. */
export function widgetValue(raw: unknown): WidgetValue | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const v = raw as Record<string, unknown>;
  if (Object.keys(v).some((k) => !["value", "unit", "label", "status", "updatedAt"].includes(k)) || !("value" in v)) return null;
  const scalar = v.value === null || ["string", "number", "boolean"].includes(typeof v.value);
  if (!scalar || (typeof v.value === "string" && v.value.length > 200)) return null;
  if (v.unit !== undefined && (typeof v.unit !== "string" || v.unit.length > 20)) return null;
  if (v.label !== undefined && (typeof v.label !== "string" || v.label.length > 80)) return null;
  if (v.status !== undefined && !["ok", "warn", "danger"].includes(v.status as string)) return null;
  if (typeof v.updatedAt !== "string" || Number.isNaN(Date.parse(v.updatedAt))) return null;
  return v as WidgetValue;
}

/** One Overview widget's state: a project file, or a feed's cached value with when it was fetched. */
export function readWidget(workspaceRoot: string, project: string, widget: WidgetConfig, options: { keepCache?: boolean } = {}): WidgetState {
  const source = widget.source as { file?: unknown; feed?: unknown } | null;
  if (!source || typeof source !== "object" || Array.isArray(source) || Object.keys(source).length !== 1) return { state: "invalid", reason: "bad-source" };
  let raw: unknown, fetchedAt: string | undefined;
  if (typeof source.file === "string") {
    if (source.file !== `${widget.id}.json`) return { state: "invalid", reason: "bad-source" };
    const folder = projectFolder(workspaceRoot, project);
    if (!folder) return { state: "missing" };
    try { raw = JSON.parse(readProjectFile(folder.dir, `_local/widgets/${source.file}`, WIDGET_FILE_MAX_BYTES).bytes.toString("utf8")); }
    catch (error) {
      if (error instanceof ProjectFileError && error.code === "missing") return { state: "missing" };
      return { state: "invalid", reason: error instanceof ProjectFileError ? error.code : "not-json" };
    }
  } else if (typeof source.feed === "string") {
    const feed = readFeed(workspaceRoot, project, source.feed, options);
    if (feed.state !== "ok") return feed;
    raw = feed.value;
    fetchedAt = feed.fetchedAt;
  } else return { state: "invalid", reason: "bad-source" };
  const value = widgetValue(raw);
  return value ? { state: "ok", value, ...(fetchedAt ? { fetchedAt } : {}) } : { state: "invalid", reason: "bad-value" };
}
