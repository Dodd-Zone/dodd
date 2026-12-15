import type { PackFolder } from "./pack-gate.mjs";

export const MODULE_PART_TYPES: readonly ["provider", "startup", "job", "page", "service"];

/** `code`: "undeclared" (no matching contribution), or the reason a declared contribution is off (for example missing-optional-dependency). */
export interface ModulePartProblem { type: string; part: string; code: string; reason?: string; message: string }
export interface ModulePartMapping {
  /** False when the folder is not a contract pack: every part loads. */
  mapped: boolean;
  provider: boolean;
  startup: boolean;
  jobs: string[];
  pages: string[];
  services: string[];
  problems: ModulePartProblem[];
}

export function mapModuleParts(input: {
  folder: PackFolder | null | undefined;
  moduleDir: string;
  manifestFile?: string | null;
  manifest: unknown;
  jobs?: string[];
}): ModulePartMapping;
export function parseModuleManifestText(text: string): unknown;
export function applyModuleParts<T>(manifest: T, mapping: ModulePartMapping): T;
