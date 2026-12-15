import type { CaptureSpec, ContentModel } from "./content-model-defaults.mjs";

export interface LoadedContentModel {
  model: ContentModel;
  source: "workspace" | "defaults";
  path: string;
  error: string | null;
}

type Fields = Record<string, string>;
export function readContentModel(file: string, present: boolean): LoadedContentModel;
export function matchPattern(pattern: string, relPath: string): Fields | null;
export function classifyPath(relPath: string, model: ContentModel): ({ kind: string } & Fields) | null;
export function captureSpecFor(kind: string, model: ContentModel): CaptureSpec | null;
