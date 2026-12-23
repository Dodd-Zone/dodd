/** Write all of `data`, or throw. `write` is there for the test. */
export function writeWhole(fd: number, data: string | Uint8Array, encoding?: BufferEncoding, write?: (fd: number, data: Uint8Array, at: number, length: number) => number): void;
