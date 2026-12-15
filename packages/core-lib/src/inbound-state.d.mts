export function packCachePath(cacheRoot: string, relative: string): string | null;
export function packStateFile(stateDir: string, packId: string, relative: string): string | null;
export function detectInboundState(stateDir: string, cacheFiles?: readonly string[]): { archive: boolean; caches: string[] };
