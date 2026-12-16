export type CoreDist = "artifact" | "source";
export const RELEASE_MANIFEST: string;
export function coreDist(coreRoot: string): CoreDist;
export function strayManifest(coreRoot: string): boolean;
