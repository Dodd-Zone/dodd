export class NotUtf8Error extends Error {
  constructor(name: string);
}
/** The text of `file`, or NotUtf8Error where writing it back would lose a letter. `name`: the file as a page shows it. */
export function readToWrite(file: string, name?: string): string;
