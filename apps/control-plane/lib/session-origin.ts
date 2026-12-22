// Who started a session and where it ran, as the readers in scripts/ write it on
// each row (startedBy and ranIn in sessions-shared.cjs). Client-safe.

/** "agent": a T3 thread or a T3 schedule started it. Everything without such a mark is "me". */
export type SessionStartedBy = "me" | "agent";

/** From what the harness writes about itself. "other": a name not seen before. null: the file does not say. */
export type SessionRanIn = "t3" | "terminal" | "desktop" | "other" | null;

/** Whose sessions a list shows. */
export const SESSION_BY = ["me", "agents", "all"] as const;
export type SessionBy = (typeof SESSION_BY)[number];

export const isSessionBy = (value: string): value is SessionBy => (SESSION_BY as readonly string[]).includes(value);

/** What every row and every detail of a session carries about its origin. */
export interface SessionOrigin {
  startedBy: SessionStartedBy;
  ranIn: SessionRanIn;
}
