export const INBOUND_ROUTE: "/inbound";
export const MAX_ROW_KEY: 500;
export const HOST_STATE_FILES: readonly string[];

export function inboundItemId(source: string, key: string): string;
export function parseInboundItemId(id: unknown): { source: string; key: string } | null;
export function inboundDecisionId(source: string, key: string): string;
export function parseInboundDecisionId(id: unknown): { source: string; key: string } | null;

export interface InboundDecision {
  /** The Review key: the same identity as the Inbound row. */
  id: string;
  /** The Inbound row's ID ("<source>:<key>"). */
  itemId: string;
  kind: string;
  label: string | null;
}
export function inboundDecision(row: unknown): InboundDecision | null;

export function isHostStatePath(relative: string): boolean;
export function isSafeCachePath(path: string): boolean;

export function parseInboundLink(input: unknown, tabs?: readonly string[]): { tab: string | null; filter: string };
export function inboundLink(parts?: { tab?: string; filter?: string }): string;

export interface OutwardTarget { owner?: string; repo?: string; account?: string }
export type OutwardTargetCheck =
  | { ok: true }
  | { ok: false; code: "account-unspecified" | "repository-unspecified" | "account-unknown" | "account-mismatch" | "repository-unknown" | "repository-mismatch"; message: string };
export function checkOutwardTarget(declared: OutwardTarget | null | undefined, current: OutwardTarget | null | undefined): OutwardTargetCheck;
