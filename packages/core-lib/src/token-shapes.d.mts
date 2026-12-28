export interface TokenSpan { id: string; start: number; end: number }
export interface TokenRule { id: string; re: RegExp; find: (text: string) => TokenSpan[] }
export function findJwts(text: string, leastLengths?: [head: number, body: number, tail: number]): TokenSpan[];
export function findGithubTokens(text: string, options?: { loose?: boolean; report?: boolean }): TokenSpan[];
export function tokenSpans(text: string, options?: { loose?: boolean; also?: { id: string; re: RegExp }[] }): TokenSpan[];
export function replaceTokens(text: string, replace: (id: string) => string, options?: { loose?: boolean; also?: { id: string; re: RegExp }[] }): string;
export const TOKEN_START: string;
export const TOKEN_RULES: readonly TokenRule[];
export const SCAN_RULES: readonly (Omit<TokenRule, "find"> & Partial<Pick<TokenRule, "find">>)[];
export function isRedactionMark(value: string): boolean;
