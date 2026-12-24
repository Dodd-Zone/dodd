import "server-only";

// The links between the notes, for Health (ops/scripts/lib/markdown-link-check.mjs). What was parsed is kept by the file's
// dates, size and number and hangs on globalThis, so that the startup code, a bundle of its own, can parse ahead for the page.

import { brokenMarkdownLinksAsync, type MarkdownLinkCheck } from "../../../../ops/scripts/lib/markdown-link-check.mjs";
import { WORKSPACE_ROOT } from "@/lib/config";
import { textOf, type Texts } from "@/lib/data/doc-cache";

const KEY = Symbol.for("dodd.file-links");
const parsed = ((globalThis as Record<symbol, unknown>)[KEY] ??= new Map()) as Map<string, unknown>;

/** `texts`: what was read ahead. `sliceMs` and `turn`: how long it may hold the process, and what it waits for in between. */
export function checkFileLinks({ texts, ...how }: { texts?: Texts; sliceMs?: number; turn?: () => Promise<void> } = {}): Promise<MarkdownLinkCheck> {
  return brokenMarkdownLinksAsync(WORKSPACE_ROOT, { cache: parsed, readText: (file) => textOf(file, texts), ...how });
}
