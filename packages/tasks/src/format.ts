// Markdown-with-frontmatter in and out, plus the small derived facts every
// surface needs (overdue, ready for an agent, checklist progress).

import { stringify as stringifyYaml } from "yaml";

import { joinFrontmatter as join, readData, splitFrontmatter as split } from "@dodd/core-lib/frontmatter";

export { briefOf, checklistOf, localDate, localDay, slugify } from "./derive.ts";

/** Frontmatter order on disk: identity, state, planning, links, bookkeeping. */
const ORDER = [
  "id", "key", "title", "status", "owner", "priority", "due", "scheduled", "estimate",
  "project", "labels", "jira", "waiting_on", "links", "refs",
  "repo", "branch", "worktree", "pr", "worker", "sessions", "source",
  "created", "updated", "done_at",
];

export interface SplitDoc {
  data: Record<string, unknown>;
  body: string;
}

/** Split "---\n<yaml>\n---\n<body>". A file without frontmatter is all body, and so is one that has words or a list between
 *  its first two lines of ---: whoever writes the file again must not lose them. */
export function splitFrontmatter(text: string): SplitDoc {
  const parts = split(text);
  if (!parts) return { data: {}, body: text.replace(/^\uFEFF/, "") };
  const data = readData(parts);
  if (data && typeof data === "object" && !Array.isArray(data)) return { data: data as Record<string, unknown>, body: parts.body };
  return { data: {}, body: parts.yaml.trim() ? text.replace(/^\uFEFF/, "") : parts.body };
}

/** Frontmatter in a stable key order. Undefined keys are left out; one without a value ("Shopping:") is somebody's words and stays. */
export function joinFrontmatter(data: Record<string, unknown>, body: string): string {
  const keys = [...ORDER.filter((k) => k in data), ...Object.keys(data).filter((k) => !ORDER.includes(k))];
  const ordered: Record<string, unknown> = {};
  for (const k of keys) if (data[k] !== undefined) ordered[k] = data[k];
  const yaml = stringifyYaml(ordered, { lineWidth: 0, nullStr: "" }).trimEnd();
  readData({ open: "", yaml, close: "", body: "", language: "" }); // throws above the limit for a header, before anything is written
  const rest = body.replace(/^\r?\n/, "");
  return join(yaml, `${rest.length ? `\n${rest}` : ""}${rest.endsWith("\n") || !rest.length ? "" : "\n"}`);
}
