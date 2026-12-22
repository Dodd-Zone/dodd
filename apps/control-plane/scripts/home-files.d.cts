import type { SessionAgentId } from "@dodd/tasks/session-agents";

export const TRANSCRIPT_DIR: Record<SessionAgentId, string>;

export interface SessionFiles {
  files: string[];
  /** Why the session folder itself could not be listed: an error code. */
  fault?: string;
  /** How many folders inside it could not be read. */
  unread: number;
}
export function sessionFiles(agent: SessionAgentId, home: string): SessionFiles;

export type HomeState = "readable" | "missing" | "noSessionFolder" | "unreadable";
export interface HomeRead {
  state: HomeState;
  /** null: not known. */
  sessions: number | null;
  /** The newest change of a session file, in ms. */
  last: number | null;
  unread: number;
  /** How many session files did not say when they changed. */
  untimed: number;
}
export function readHome(agent: SessionAgentId, home: string): HomeRead;
/** A home of which nothing is known but its state. */
export function nothing(state: HomeState): HomeRead;
