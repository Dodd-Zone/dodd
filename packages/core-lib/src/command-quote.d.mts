export interface QuoteCommandArgOptions {
  platform?: NodeJS.Platform;
  shell?: "cmd" | "bash";
  quotes?: "single" | "double";
  bare?: boolean;
}
export function quoteCommandArg(value: unknown, options?: QuoteCommandArgOptions): string;
