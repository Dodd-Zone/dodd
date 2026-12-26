export const SETTLED_MS: number;
export function stampOf(file: string): { stamp: string; changed: number } | undefined;
export interface FolderMemory {
  /** What `make` made of the file: now, or earlier while the file is the same. Not to be changed by the caller. */
  read<T>(file: string, make: (file: string) => T): T;
  /** Forgets the files that were not asked for since the reader was made. */
  done(): void;
}
export function folderMemory(kind: string, folder: string): FolderMemory;
