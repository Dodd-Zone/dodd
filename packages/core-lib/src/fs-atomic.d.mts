/** Write `data` to a temp file, flush it, and rename it over `file`; a busy file is tried again (Windows). */
export function writeFileAtomic(file: string, data: string | Uint8Array, encoding?: BufferEncoding, mode?: number): void;
