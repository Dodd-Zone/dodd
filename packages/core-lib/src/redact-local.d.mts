export function redactLocal(
  text: string,
  opts?: { roots?: Array<[string, string]>; tmp?: string; home?: string; host?: string },
): string;
