export interface QuoteCommandArgOptions {
  platform?: NodeJS.Platform;
  shell?: "cmd" | "bash" | "powershell";
  quotes?: "single" | "double";
  bare?: boolean;
}
export function quoteCommandArg(value: unknown, options?: QuoteCommandArgOptions): string;
