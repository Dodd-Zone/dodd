// What a task link is, and how to label it, for the panel of a task
// (components/tasks/task/TaskParts.tsx). Pure, so scripts/task-links.selftest.ts can
// check it without a browser.
//
// - http(s) URLs open in a new tab, with a short label: "widgets#12" for a
//   GitHub pull request or issue, "ABC-123" for a Jira issue, host + path else.
// - Paths on this machine (absolute Windows, UNC or POSIX) show their last two
//   segments; the whole path is the tooltip, and a click copies it.
// - [[wiki-links]] stay wiki-links.
// - Anything else is plain text.

export type TaskLink =
  | { kind: "url"; href: string; label: string }
  | { kind: "path"; path: string; label: string }
  | { kind: "wiki"; target: string; label: string }
  | { kind: "text"; text: string };

const WIKI = /^\[\[([^\]|\n]+?)(?:\|([^\]\n]+))?\]\]$/;
const URL_RE = /^https?:\/\/\S+$/i;
/** C:\x, C:/x, \\server\share, /x (not //x, which is protocol-relative). */
const ABS_PATH = /^(?:[A-Za-z]:[\\/]|\\\\[^\\]|\/(?!\/))/;

/** The last `n` segments of a path, "…/"-prefixed when anything was cut. */
export function shortPath(p: string, n = 2): string {
  const trimmed = p.trim().replace(/[\\/]+$/, "");
  const sep = trimmed.includes("\\") && !trimmed.includes("/") ? "\\" : "/";
  const parts = trimmed.split(/[\\/]+/).filter(Boolean);
  if (parts.length <= n) return trimmed || p;
  return `…${sep}${parts.slice(-n).join(sep)}`;
}

/** A short label for a URL. */
export function urlLabel(href: string): string {
  let u: URL;
  try {
    u = new URL(href);
  } catch {
    return href;
  }
  const host = u.hostname.replace(/^www\./, "");
  const segs = u.pathname.split("/").filter(Boolean);
  if (host === "github.com" && segs.length >= 4 && (segs[2] === "pull" || segs[2] === "issues") && /^\d+$/.test(segs[3])) {
    return `${segs[1]}#${segs[3]}`;
  }
  if (host === "github.com" && segs.length >= 2) return `${segs[0]}/${segs[1]}`;
  const jira = u.pathname.match(/\/browse\/([A-Z][A-Z0-9]+-\d+)/);
  if (jira) return jira[1];
  const selected = u.searchParams.get("selectedIssue");
  if (selected && /^[A-Z][A-Z0-9]+-\d+$/.test(selected)) return selected;
  const path = segs.length ? `/${segs.slice(-2).join("/")}` : "";
  const label = `${host}${segs.length > 2 ? "/…" : ""}${path}`;
  return label.length > 60 ? `${label.slice(0, 59)}…` : label;
}

export function isAbsolutePath(s: string): boolean {
  return ABS_PATH.test(s.trim());
}

/** Classify one link-ish string (a `links` entry, `pr`, `repo`, `worktree`, a ref). */
export function classifyLink(raw: string): TaskLink {
  const s = raw.trim();
  const w = s.match(WIKI);
  if (w) return { kind: "wiki", target: w[1].trim(), label: (w[2] ?? w[1]).trim() };
  if (URL_RE.test(s)) return { kind: "url", href: s, label: urlLabel(s) };
  if (isAbsolutePath(s)) return { kind: "path", path: s, label: shortPath(s) };
  return { kind: "text", text: s };
}
