/** Write `data` to a temp file, flush it, and rename it over `file`; a busy file is tried again (Windows). */
export function writeFileAtomic(file: string, data: string | Uint8Array, encoding?: BufferEncoding, mode?: number): void;
/** `renameSync` that is tried again while the file is busy (Windows). */
export function renameRetrying(from: string, to: string): void;
