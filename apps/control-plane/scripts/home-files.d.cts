import type { SessionAgentId } from "@dodd/tasks/session-agents";

export const TRANSCRIPT_DIR: Record<SessionAgentId, string>;

/** The home holds the harness's session folder, so the Sessions page reads it. */
export function holdsSessions(agent: SessionAgentId, home: string): boolean;

export interface SessionFiles {
  files: string[];
  /** Why the session folder itself could not be listed: an error code. */
  fault?: string;
  /** How many folders inside it could not be read. */
  unread: number;
  /** Links inside it, which no reader follows. */
  links: number;
}
export function sessionFiles(agent: SessionAgentId, home: string): SessionFiles;

export type HomeState = "readable" | "missing" | "noSessionFolder" | "unreadable";
export interface HomeRead {
  state: HomeState;
  /** holdsSessions: it takes one of the places for further homes. */
  used: boolean;
  /** null: not known. */
  sessions: number | null;
  /** The newest change of a session file, in ms. */
  last: number | null;
  /** The oldest session file, in ms: the earliest time any of them was made or last changed. */
  first: number | null;
  unread: number;
  /** Links inside the session folder. They are not followed, so what they lead to is in no count and no list. */
  links: number;
  /** The process that reads the home did not answer in time. */
  silent?: boolean;
  /** How many session files did not say when they changed. */
  untimed: number;
  /** The newest days on which sessions were made in this home, newest first: how many, and when the last of them. */
  made: { at: number; count: number }[];
  /** How many session files did not say when they were made. */
  undated: number;
}
export function readHome(agent: SessionAgentId, home: string): HomeRead;
/** A home of which nothing is known but its state. */
export function nothing(state: HomeState, used?: boolean): HomeRead;
