export const CORE_RULES_FILE: string;
export const CORE_RULES_SOURCE: string;
export type CoreRulesState = "absent" | "current" | "stale" | "newer" | "edited" | "foreign";
export interface CoreRulesCopy { state: CoreRulesState; version: string | null; damaged: boolean }
export function coreRulesText(source: string, version?: string | null): string;
export function coreRulesState(text: string | null, source: string, own?: string | null): CoreRulesCopy;
export function readCoreRules(ws: string, core: string): CoreRulesCopy & { text: string | null; source: string; own: string | null };
export function holdsCoreRules(text: string): boolean;
export function newerCopy(copy: { version: string | null; own: string | null }): string;
