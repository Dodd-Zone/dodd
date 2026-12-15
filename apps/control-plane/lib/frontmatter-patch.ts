import { patchFrontmatter as patch } from "@dodd/core-lib/frontmatter";

export type FrontmatterValue = string | boolean | null;

export function patchFrontmatter(raw: string, updates: Record<string, FrontmatterValue>): string {
  return patch(raw, updates, true);
}
