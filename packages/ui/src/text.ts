/** Text that may come from data: trimmed, or the fallback when there is none, so a blank value never leaves a control without a name. */
export function textOr(value: unknown, fallback: string): string {
  const text = typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
  return text || fallback;
}
