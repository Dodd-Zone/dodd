export interface BrokenMarkdownLink {
  /** The file with the link, relative to content/. */
  file: string;
  title: string;
  target: string;
  kind: "missing" | "case" | "heading";
  anchor: string | null;
  targetTitle: string | null;
}

export interface MarkdownLinkCheck {
  broken: BrokenMarkdownLink[];
  files: number;
  /** Files and folders, relative to content/, that were not checked. */
  unread: { file: string; why: "unreadable" | "too-large" }[];
}

export function brokenMarkdownLinks(ws: string, opts?: { cache?: Map<string, unknown> }): MarkdownLinkCheck;
export function brokenMarkdownLinksAsync(ws: string, opts?: { cache?: Map<string, unknown>; sliceMs?: number; readText?: (file: string) => string; turn?: () => Promise<void> }): Promise<MarkdownLinkCheck>;
