// Why nothing came of a note, in words for the page. The whole message goes into the log.

import { cantRead, ofSystem, writeError } from "./read-error";

/** The note itself could not be opened. Everything that is written goes to a file with another name, and is moved. */
const isNote = (err: unknown, id: string) => {
  const { path: at = "", syscall } = err as NodeJS.ErrnoException;
  return ofSystem(err) && (syscall === "open" || syscall === "read") && at.replaceAll("\\", "/").endsWith(`/${id}`);
};

/** `tasks`: it was to become tasks, not only to be archived. */
export const noteError = (id: string, err: unknown, tasks = false): string =>
  isNote(err, id) ? cantRead(id, err) : tasks ? writeError("The task's file", err) : writeError("The note's file", err, "archived");
