// Types for failure-line.mjs.
export function failureLine(text: string): { start: number; end: number } | null;
export function isNoFailure(text: string, line: { start: number; end: number } | null, entries: unknown): boolean;
export function readNotFailures(ws: string): string[];
export function notFailuresProblems(list: unknown): string[];
