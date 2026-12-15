// Types for session-roots.mjs ("@dodd/lessons/session-roots", also re-exported by index.d.ts).
export type SessionParentKind = "mission" | "initiative" | "meta" | "review";
export interface SessionParent {
  kind: SessionParentKind;
  /** The mission or initiative folder name; "meta" for meta and review sessions. */
  slug: string;
  /** The parent's own folder, content-relative: missions/<m>, meta/initiatives/<i>, or meta. */
  home: string;
  /** The folder its sessions are in, content-relative. */
  sessions: string;
}
export interface SessionFolder {
  rel: string;
  abs: string;
  name: string;
  parent: SessionParent;
}
export const SESSION_ROOTS: ({ kind: SessionParentKind; parents: string } | { kind: SessionParentKind; dir: string })[];
export const SESSION_TOPS: string[];
/** With noAliases, pass a canonical workspace path so alias directories can be skipped. */
export function listSessionFolders(contentDir: string, options?: { noAliases?: boolean }): SessionFolder[];
export function parseSessionPath(p: string): { rel: string; name: string; parent: SessionParent; rest: string } | null;
export function parentLabel(parent: SessionParent): string;
/** Frontmatter keys holding a session id: session_id (written), session_ids, and the older harness keys (read). */
export const SESSION_ID_KEYS: string[];
/** Session ids in a markdown file's frontmatter under any SESSION_ID_KEYS key. */
export function sessionIdsInHead(head: string): string[];
