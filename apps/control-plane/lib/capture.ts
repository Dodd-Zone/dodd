// Quick-capture scaffolds + report read/unread persistence.
// Ported from src/capture.js — keeps export names and runtime behavior identical.

import fs from "node:fs";
import path from "node:path";
import { stringifyFrontmatter } from "@/lib/frontmatter.mjs";
import { writeFileAtomic } from "@dodd/core-lib";
import { readToWrite } from "@dodd/core-lib/read-to-write";
import { localDate } from "@dodd/tasks/derive";

import { CONTENT_ROOT } from "./config";
import { captureSpecFor, contentModel } from "./content-model";
import type { CaptureSpec } from "./content-model-defaults";
import { patchFrontmatter } from "./frontmatter-patch";
import { invalidateLinkCache } from "./links";
import { bumpContentGeneration } from "./content-watch";
import { isSafeSlug } from "./safe-slug";
import { makeLogger } from "./logger";

const log = makeLogger("capture");

const SLUG_RE = /^[a-zA-Z0-9._-]+$/;
const DATED_SLUG_RE = /^\d{4}-\d{2}-\d{2}-[a-zA-Z0-9._-]+$/;

function ensureDatedSlug(slug: string | null | undefined): string | null {
  if (!slug) return null;
  return DATED_SLUG_RE.test(slug) ? slug : `${localDate()}-${slug}`;
}

// Options passed to a capture kind's validate/resolve hooks.
export interface CaptureOpts {
  slug?: string;
  title?: string;
  domain?: string;
  [key: string]: unknown;
}

// A validation failure (null means valid).
export interface CaptureValidationError {
  error: string;
}

// The resolved placement + frontmatter for a captured item.
export interface CaptureResolved {
  folder: string;
  file: string;
  title: string;
  frontmatter: Record<string, unknown>;
  extraDirs?: string[];
}

// Capture kinds come from the content model (content.yaml, or the built-in
// defaults): each kind with a `capture:` spec can be created. One generic
// validator + resolver replaces the per-kind code that used to live here.

/** Kinds that can be captured, in model order. */
export function captureKinds(): string[] {
  return contentModel().kinds.filter((k) => k.capture).map((k) => k.id);
}

export function isCaptureKind(kind: string): boolean {
  return captureSpecFor(kind) !== null;
}

function fill(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? vars[k] : m));
}

function fillValues(value: unknown, vars: Record<string, string>): unknown {
  if (typeof value === "string") return fill(value, vars);
  if (Array.isArray(value)) return value.map((v) => fillValues(v, vars));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fillValues(v, vars)]));
  }
  return value;
}

function validateCapture(spec: CaptureSpec, { slug, domain }: CaptureOpts): CaptureValidationError | null {
  const bare = spec.dated ? (slug || "").replace(/^\d{4}-\d{2}-\d{2}-/, "") : slug;
  // isSafeSlug also refuses "." and "..", which SLUG_RE accepts and which resolve to the parent folder.
  if (!slug || !bare || !SLUG_RE.test(bare) || !isSafeSlug(bare)) {
    return { error: "The file name can have only letters, digits, dots, - and _, and not dots alone." };
  }
  if (spec.domains && !spec.domains.includes(domain as string)) {
    return { error: `domain must be one of: ${spec.domains.join(", ")}` };
  }
  return null;
}

function resolveCapture(spec: CaptureSpec, { slug, title, domain }: CaptureOpts): CaptureResolved {
  const s = (spec.dated ? ensureDatedSlug(slug) : slug) as string;
  const vars: Record<string, string> = {
    slug: s,
    slugFile: s.endsWith(".md") ? s : `${s}.md`,
    domain: (domain as string) ?? "",
    today: localDate(),
  };
  return {
    folder: fill(spec.folder, vars),
    file: fill(spec.file, vars),
    title: title || s,
    frontmatter: fillValues(spec.frontmatter, vars) as Record<string, unknown>,
    extraDirs: (spec.extraDirs ?? []).map((d) => fill(d, vars)),
  };
}

/** Mission statuses from the content model, in picker order. */
export function missionStatuses(): string[] {
  return contentModel().statuses;
}


// The result of scaffolding one item.
export interface ScaffoldResult {
  id: string;
  folder: string;
  file: string;
}

const isEmpty = (value: unknown) => value === "" || value == null || (Array.isArray(value) && !value.length);
/** What an inbox note knew about itself, beside what the kind writes at the top of its documents. What the kind sets stays, and an empty field
 *  of it is filled. A title goes only where the kind keeps one there: the others have it as their heading. */
const withCarried = (own: Record<string, unknown>, carried: Record<string, unknown>) =>
  ({ ...own, ...Object.fromEntries(Object.entries(carried).filter(([key, value]) => !isEmpty(value) && isEmpty(own[key]) && (key !== "title" || key in own))) });

// Scaffold one item. `existingBody` carries inbox body content into the new item, `carried` the note's own properties.
export function scaffoldItem(kind: string, opts: CaptureOpts, existingBody: string | null = null, carried: Record<string, unknown> = {}): ScaffoldResult {
  const spec = captureSpecFor(kind);
  if (!spec) throw new Error(`unsupported kind: ${kind}`);
  const v = validateCapture(spec, opts);
  if (v) throw new Error(v.error);
  const r = resolveCapture(spec, opts);

  // All capture kinds live in the content tier; write under CONTENT_ROOT but keep
  // the returned id logical (e.g. "missions/draft/..."). Guard pins under CONTENT_ROOT.
  // A "." or ".." segment would climb out of the kind's folder even though the result stays under CONTENT_ROOT.
  if ([...r.folder.split(/[\\/]/), ...r.file.split(/[\\/]/)].some((seg) => seg === "." || seg === "..")) throw new Error("forbidden destination");
  const absFolder = path.join(CONTENT_ROOT, r.folder);
  const absFile = path.join(absFolder, r.file);
  if (!absFile.startsWith(CONTENT_ROOT + path.sep)) throw new Error("forbidden destination");
  if (fs.existsSync(absFile)) throw new Error(`already exists: ${r.folder}/${r.file}`);

  fs.mkdirSync(absFolder, { recursive: true });
  for (const extra of r.extraDirs || []) {
    fs.mkdirSync(path.join(CONTENT_ROOT, extra), { recursive: true });
  }

  let body: string;
  if (existingBody != null) {
    body = existingBody.startsWith("\n") ? existingBody : "\n" + existingBody;
  } else {
    body = `# ${r.title}\n` + (spec.body ?? "\n");
  }
  const fmHeader = stringifyFrontmatter(body, withCarried(r.frontmatter, carried));
  writeFileAtomic(absFile, fmHeader);

  log.info(`scaffolded ${kind}`, { folder: r.folder, file: r.file });
  invalidateLinkCache();
  return { id: `${r.folder}/${r.file}`.replace(/\\/g, "/"), folder: r.folder, file: r.file };
}

// Update the reviewed flag in a report's frontmatter. Only the `reviewed` and
// `reviewed_at` lines change; the rest of the file is written back byte-for-byte.
// To have read a report is no change of it, so it keeps its age: a second more, because a file with
// the same time counts as read already (lib/data/doc-cache.ts).
export function writeReviewed(filePath: string, reviewed: unknown): void {
  const raw = readToWrite(filePath, `content/${path.relative(CONTENT_ROOT, filePath).replaceAll("\\", "/")}`);
  const out = patchFrontmatter(raw, {
    reviewed: reviewed !== false,
    reviewed_at: reviewed === false ? null : new Date().toISOString(),
  });
  if (out === raw) return;
  const { atime, mtimeMs } = fs.statSync(filePath);
  writeFileAtomic(filePath, out);
  fs.utimesSync(filePath, atime, new Date(mtimeMs + 1000));
  bumpContentGeneration(); // the next list must show it, without waiting for the file watcher
}
