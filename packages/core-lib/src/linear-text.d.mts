export function newlineTerminatedLines(text: string): string[];
export function stripTrailingComment(text: string): string;
export function replaceEmails(text: string, replace: (address: string) => string): string;
export function lineValueAfterKey(text: string, key: string, quotes?: boolean): string | undefined;
export function instanceValue(text: string, key: string, value: RegExp, options?: { acrossLines?: boolean }): string | undefined;
export function onOneLine(text: string, first: string, second: string): boolean;
