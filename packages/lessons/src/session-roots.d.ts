// Types for session-roots.mjs ("@dodd/lessons/session-roots", also re-exported by index.d.ts).
export type SessionParentKind = "mission";
export interface SessionParent {
  kind: SessionParentKind;
  /** The mission folder name. */
  slug: string;
  /** The parent's own folder, content-relative: missions/<m>. */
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
export const SESSION_ROOTS: { kind: SessionParentKind; parents: string }[];
export const SESSION_TOPS: string[];
/** With noAliases, pass a canonical workspace path so alias directories can be skipped. */
export function listSessionFolders(contentDir: string, options?: { noAliases?: boolean; onError?: (error: unknown) => void }): SessionFolder[];
export function parseSessionPath(p: string): { rel: string; name: string; parent: SessionParent; rest: string } | null;
export function parentLabel(parent: SessionParent): string;
/** Frontmatter keys holding a session id: session_id (written), session_ids, and the older harness keys (read). */
export const SESSION_ID_KEYS: string[];
/** The beginning of a log, with its whole frontmatter, or "" when it can't be read. */
export function logHead(file: string): string;
/** Session ids in a markdown file's frontmatter under any SESSION_ID_KEYS key. */
export function sessionIdsInHead(head: string): string[];
