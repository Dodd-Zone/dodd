import "server-only";

// Content model loader: <workspace>/content.yaml, or the built-in defaults
// (lib/content-model-defaults.ts) when the file is absent. The file replaces the
// defaults as a whole. When it exists but is invalid, the defaults are used and
// the error is returned so the shell can show it; nothing falls back silently.
//
// Kept out of the scheduler's import graph on purpose (instrumentation.ts only
// loads @dodd/jobs), so a bad content.yaml cannot stop scheduled jobs.

import fs from "node:fs";
import path from "node:path";
import { WORKSPACE_ROOT } from "./config";
import { type ContentModel } from "./content-model-defaults";
import { configureContentView, contentViewOf } from "./content-model-client";
import { captureSpecFor as captureSpec, classifyPath as classify, readContentModel, type LoadedContentModel } from "@dodd/core-lib/content-model";

export { matchPattern, type LoadedContentModel } from "@dodd/core-lib/content-model";
export const CONTENT_MODEL_FILE = path.join(WORKSPACE_ROOT, "content.yaml");

let cached: { stamp: string; loaded: LoadedContentModel } | null = null;

export function loadContentModel(): LoadedContentModel {
  let stamp = "absent";
  try {
    const st = fs.statSync(CONTENT_MODEL_FILE);
    stamp = `${st.mtimeMs}:${st.size}`;
  } catch {
    /* absent */
  }
  if (cached && cached.stamp === stamp) return cached.loaded;

  const loaded = readContentModel(CONTENT_MODEL_FILE, stamp !== "absent");
  configureContentView(contentViewOf(loaded.model));
  cached = { stamp, loaded };
  return loaded;
}

export function contentModel(): ContentModel {
  return loadContentModel().model;
}

export function classifyPath(relPath: string, model: ContentModel = contentModel()) {
  return classify(relPath, model);
}

export function captureSpecFor(kind: string, model: ContentModel = contentModel()) {
  return captureSpec(kind, model);
}

// Configure the client-safe view (labels, statuses, ...) for server renders as
// soon as the server data layer loads, before any title or chip is formatted.
loadContentModel();
