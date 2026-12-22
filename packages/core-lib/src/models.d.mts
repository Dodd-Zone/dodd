export interface ModelEntry {
  match: string;
  family: string;
  vendor: string;
  tier: number;
  pool: "5h" | "7d" | "5h+7d" | "credits";
  scarce?: string;
  effortTiers?: Record<string, number>;
}

export interface TargetEntry {
  label: string;
  model?: string;
  family?: string;
  effort?: "low" | "medium" | "high" | "xhigh" | "max" | null;
}

export interface HarnessCatalog {
  models: ModelEntry[];
  targets: Record<string, TargetEntry>;
  authorOverrides?: Record<string, Record<string, TargetEntry>>;
}

export interface ModelCatalog {
  authorVendors?: Record<string, string[]>;
  harnesses: Record<string, HarnessCatalog>;
}

export function defaultCatalog(): ModelCatalog;
export function parseSimpleYaml(text: string): Record<string, unknown>;
export function quoteFlowKeys(text: string): string;
export function readWorkspaceModelOverrides(home: string | null): Partial<ModelCatalog> | null;
export function mergeCatalog(base: ModelCatalog, override: Partial<ModelCatalog> | null): ModelCatalog;
export function loadCatalog(home?: string | null, override?: Partial<ModelCatalog> | null): ModelCatalog;
export function matchModel(harness: string, model: string | null | undefined, catalog?: ModelCatalog): ModelEntry | null;
export function modelFamily(model: string | null | undefined, harness?: string | null, catalog?: ModelCatalog): string | null;
export function modelVendor(harness: string, model: string | null | undefined, catalog?: ModelCatalog): string | null;
export function modelTier(harness: string, model: string | null | undefined, effort?: string | null, catalog?: ModelCatalog): number | null;
export function modelPool(harness: string, model: string | null | undefined, catalog?: ModelCatalog): ModelEntry["pool"] | null;
export function modelScarce(harness: string, model: string | null | undefined, catalog?: ModelCatalog): string | null;
export function targetForModel(harness: string, archetype: string, opts?: { authorFamily?: string | null; catalog?: ModelCatalog }): TargetEntry | null;
export function familyRanks(harness: string, catalog?: ModelCatalog): Record<string, number>;
export function catalogProblems(catalog?: ModelCatalog): string[];
export function authorPattern(catalog?: ModelCatalog): RegExp | null;
export function authorVendor(text: string | null | undefined, catalog?: ModelCatalog): string | null;
