// Kind labels and capture destinations, read from the content model view (content.yaml, or lib/content-model-defaults.ts).

import { contentView } from "./content-model-client";

export function kindLabel(kind: string): string {
  return contentView().labels[kind] || kind;
}

/** Capture-dialog hint for where a new item of this kind is written. */
export function kindDestination(kind: string): string | undefined {
  return contentView().destinations[kind];
}
