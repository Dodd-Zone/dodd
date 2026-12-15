// The parts of the content model that client components need: kind labels, dot
// colors, capture destinations, and mission statuses. Client code cannot read
// content.yaml, so the server loader (lib/content-model.ts) and the client Shell
// call configureContentView with the workspace's view before anything renders;
// until then the built-in defaults apply.

import { DEFAULT_CONTENT_MODEL, type ContentModel } from "./content-model-defaults";

export interface ContentView {
  labels: Record<string, string>;
  dots: Record<string, string>;
  destinations: Record<string, string>;
  /** Kinds the capture dialog can create, in model order. */
  captureKinds: string[];
  /** Allowed intel-style {domain} values per capture kind. */
  captureDomains: Record<string, string[]>;
  statuses: string[];
}

export function contentViewOf(model: ContentModel): ContentView {
  const view: ContentView = {
    labels: {},
    dots: {},
    destinations: {},
    captureKinds: [],
    captureDomains: {},
    statuses: [...model.statuses],
  };
  for (const k of model.kinds) {
    view.labels[k.id] = k.label;
    if (k.dot) view.dots[k.id] = k.dot;
    if (k.capture) {
      view.destinations[k.id] = k.capture.destination;
      view.captureKinds.push(k.id);
      if (k.capture.domains) view.captureDomains[k.id] = [...k.capture.domains];
    }
  }
  return view;
}

let current: ContentView = contentViewOf(DEFAULT_CONTENT_MODEL);

export function configureContentView(view: ContentView): void {
  current = view;
}

export function contentView(): ContentView {
  return current;
}
