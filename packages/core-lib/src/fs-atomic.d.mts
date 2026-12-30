/** Write `data` to a temp file, flush it, and rename it over `file`; a busy file is tried again (Windows). */
export function writeFileAtomic(file: string, data: string | Uint8Array, encoding?: BufferEncoding, mode?: number, check?: () => void): void;
/** `renameSync` that is tried again while the file is busy (Windows). */
export function renameRetrying(from: string, to: string, check?: () => void): void;
/** Another program saved the file between Dodd's read and its write. Nothing was written. */
export class FileChangedError extends Error {}
/** What another program saved too late is in the file that the message names. */
export class SavedBesideError extends Error {}
/** Whether the file still holds exactly the text `before` (readToWrite). */
export function stillHolds(file: string, before: string): boolean;
/** writeFileAtomic that throws FileChangedError when the file no longer holds `before`. */
export function replaceFile(file: string, before: string, data: string): void;
/** Removes a file, and tries again while it is busy (Windows). One that is gone already is fine. */
export function removeRetrying(file: string): void;
/** Does a read-change-write again, from the read on, when another program saved in between. */
export function againWhenChanged<T>(run: () => T, tries?: number): T;
