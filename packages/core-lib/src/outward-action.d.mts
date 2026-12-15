import type { OutwardTarget, OutwardTargetCheck } from "./inbound-contract.mjs";

export function runOutwardAction<T>(args: {
  declared: OutwardTarget | null | undefined;
  resolve: () => OutwardTarget | null | undefined | Promise<OutwardTarget | null | undefined>;
  execute: (current: OutwardTarget) => T | Promise<T>;
}): Promise<{ ran: true; result: T } | { ran: false; refusal: Exclude<OutwardTargetCheck, { ok: true }> }>;

export function ghActingTarget(args: {
  owner: string;
  repo: string;
  env?: NodeJS.ProcessEnv;
  run?: (args: string[], env: NodeJS.ProcessEnv) => string | null;
  runToken?: (account: string) => string;
}): { env: NodeJS.ProcessEnv; resolve(): OutwardTarget };
