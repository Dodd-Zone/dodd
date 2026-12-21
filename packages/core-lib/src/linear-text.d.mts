export function trimTrailingSlashes(text: string): string;
export function trimSlashes(text: string): string;
export function trimTrailingSeparators(text: string): string;
export function newlineTerminatedLines(text: string): string[];
export function stripTrailingComment(text: string): string;
export function replaceEmails(text: string, replace: (address: string) => string): string;
export function lineValueAfterKey(text: string, key: string, quotes?: boolean): string | undefined;
