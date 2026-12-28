// The text of a file that is changed and written back. Read as UTF-8, a byte that is none becomes "\ufffd", also on a line nobody
// touches: shown, that is a small flaw; written back, the letter is lost for good. So such a file is refused before anything is
// written, and nobody guesses in which encoding it is.

import fs from "node:fs";
import path from "node:path";

export class NotUtf8Error extends Error {
  /** `name`: the file as a page shows it, never its full path. */
  constructor(name) {
    super(`${name} isn't saved as UTF-8, so a change would lose some of its letters. Open it in an editor, save it as UTF-8, then try again.`);
    this.name = "NotUtf8Error";
  }
}

/** The text of `file`, as readFileSync(file, "utf8") gives it. Throws NotUtf8Error where writing that text back would lose a letter. */
export function readToWrite(file, name = path.basename(file)) {
  const bytes = fs.readFileSync(file);
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new NotUtf8Error(name);
  }
}
