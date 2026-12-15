export interface ClassifyRule {
  /** Path pattern relative to the logical root, "/"-separated. Segments:
   *  literal, `*` (one segment), `{name}` (one segment, captured as a field),
   *  `**` (zero or more segments). The first matching rule wins. */
  match: string;
  /** Kind to emit; omit together with `skip: true` to hide matching files. */
  kind?: string;
  skip?: boolean;
  /** Fixed extra fields added to the classification. */
  fields?: Record<string, string>;
}

export interface CaptureSpec {
  /** Folder for the new item. Placeholders: {slug}, {domain}. */
  folder: string;
  /** File name. Placeholders: {slug}; {slugFile} is the slug with ".md" ensured. */
  file: string;
  /** Prefix the slug with today's YYYY-MM-DD- (unless it already has one). */
  dated?: boolean;
  /** Allowed values for the {domain} placeholder (capture asks for one). */
  domains?: string[];
  /** Frontmatter written to the new file. String values may use {today} and {slug}. */
  frontmatter: Record<string, unknown>;
  /** Extra folders created alongside (same placeholders as `folder`). */
  extraDirs?: string[];
  /** Body after the "# Title" heading. */
  body?: string;
  /** Hint shown in the capture dialog. */
  destination: string;
}

export interface KindDef {
  id: string;
  label: string;
  /** Reuse another kind's [data-kind] dot color (CSS has no token for this kind). */
  dot?: string;
  capture?: CaptureSpec;
}

export interface StaleRule {
  kind: string;
  status?: string;
  days: number;
}

export interface ContentModel {
  classify: ClassifyRule[];
  kinds: KindDef[];
  /** Mission statuses, in picker order. */
  statuses: string[];
  /** The "Stale watch" view: items of this kind (and status) untouched for N days. */
  stale: StaleRule[];
}

export const DEFAULT_CONTENT_MODEL: ContentModel;
export const WORKSPACE_CONTENT_DIRS: readonly string[];
