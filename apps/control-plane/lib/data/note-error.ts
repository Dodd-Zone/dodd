// Why nothing came of a note, in words for the page. The whole message goes into the log.

import { cantRead, ofSystem, writeError } from "./read-error";

/** The note itself could not be opened. Everything that is written goes to a file with another name, and is moved. */
const isNote = (err: unknown, id: string) => {
  const { path: at = "", syscall } = err as NodeJS.ErrnoException;
  return ofSystem(err) && (syscall === "open" || syscall === "read") && at.replaceAll("\\", "/").endsWith(`/${id}`);
};

/** `what` could not be `done`, unless the note itself could not be read. */
export const noteError = (id: string, err: unknown, what = "The note's file", done = "archived"): string =>
  isNote(err, id) ? cantRead(id, err) : writeError(what, err, done);
