export interface BrokenMarkdownLink {
  /** The file with the link, relative to content/. */
  file: string;
  title: string;
  target: string;
  kind: "missing" | "case" | "heading";
  anchor: string | null;
  targetTitle: string | null;
}

export function brokenMarkdownLinks(ws: string, opts?: { cache?: Map<string, unknown> }): { broken: BrokenMarkdownLink[]; files: number };
