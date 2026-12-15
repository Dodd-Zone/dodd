export const OUTCOME_SCHEMA: "dodd.outcome/1";
export const OUTCOME_STORES: readonly ["decision", "knowledge", "lesson"];
export const OUTCOME_ROOT: "content/outcomes";
/** An outcome file is a few hundred bytes; a larger file is not one. */
export const OUTCOME_MAX_BYTES: 4096;
export const OUTCOME_LIMITS: Readonly<{ id: number; effect: number; subject: number; summary: number }>;

export type OutcomeStore = "decision" | "knowledge" | "lesson";

export interface Outcome {
  schema: typeof OUTCOME_SCHEMA;
  store: OutcomeStore;
  /** The owning store's own id (a question id, an update id, a candidate id). */
  id: string;
  /** Orders the states of one identity: higher replaces lower. */
  seq: number;
  /** A short lowercase word: answered, withdrawn, applied, rejected, ... */
  effect: string;
  /** ISO UTC time of the effect. */
  at: string;
  subject: string;
  summary: string;
}

export interface OutcomeInput {
  store: OutcomeStore;
  id: string;
  seq: number;
  effect: string;
  at: string | Date;
  subject: string;
  summary: string;
}

export type PublishStatus = "created" | "same" | "updated" | "conflict" | "unavailable" | "failed";
export interface PublishResult {
  status: PublishStatus;
  /** Workspace-relative path with forward slashes. */
  path: string;
  /** The error code when status is "failed". */
  code?: string;
}

export class OutcomeError extends Error {
  constructor(code: string, message: string);
  readonly code: string;
}

export function shortText(text: unknown, max: number): string;
export function buildOutcome(input: OutcomeInput | Outcome): Outcome;
export function renderOutcome(outcome: Outcome): string;
export function parseOutcome(text: string): Outcome | null;
/** The file name of an identity: the id in lower case. */
export function outcomeFile(id: string): string;
export function outcomePath(store: OutcomeStore, id: string): string;
export function publishOutcome(workspaceRoot: string, outcome: OutcomeInput | Outcome, hooks?: { beforeCreate?: (file: string) => void }): PublishResult;
/** Walk to a store folder without following a link: ok with the folder, absent, or invalid (a link or a non-folder). */
export function storeFolder(workspaceRoot: string, store: OutcomeStore): { state: "ok"; dir: string } | { state: "absent" | "invalid" };
export function readOutcome(workspaceRoot: string, store: OutcomeStore, id: string): { state: "absent" | "present" | "invalid"; outcome?: Outcome };

export interface PendingOutcome { store: OutcomeStore; id: string; file: string }
/** Outcomes whose write was attempted but could not complete; their intent is kept in private state. */
export function pendingOutcomes(workspaceRoot: string): PendingOutcome[];
/** Publish the pending outcomes again. Never creates one for an effect nobody tried to publish. */
export function reconcileOutcomes(workspaceRoot: string): { pending: number; settled: number; remaining: number };
export type OutcomeFolderState = "absent" | "invalid" | "empty" | "present";
export interface OutcomeStoreInventory { state: OutcomeFolderState; files: number; count: number; invalid: number; unchecked: number }
export interface OutcomeInventory {
  state: OutcomeFolderState;
  total: number;
  invalid: number;
  unchecked: number;
  truncated: boolean;
  stores: Record<OutcomeStore, OutcomeStoreInventory>;
}
export function inventoryOutcomes(workspaceRoot: string): OutcomeInventory;
