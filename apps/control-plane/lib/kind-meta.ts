// Kind labels, dot colors and capture destinations, read from the content model
// view (content.yaml, or lib/content-model-defaults.ts). The kind/status COLORS
// themselves live in globals.css as CSS custom properties (--kind-*, --status-*)
// keyed off [data-kind] / status class; a kind with no token of its own names
// another kind's token as its `dot` (investigation uses decision's).

import { contentView } from "./content-model-client";

export function kindLabel(kind: string): string {
  return contentView().labels[kind] || kind;
}

export function kindDotKind(kind: string): string {
  return contentView().dots[kind] || kind;
}

/** Capture-dialog hint for where a new item of this kind is written. */
export function kindDestination(kind: string): string | undefined {
  return contentView().destinations[kind];
}
