/** The text with every secret replaced by mark(id), "•••" without one. `id` is null for a value found by the name before it. */
export function maskSecrets(text: string, mark?: (id: string | null) => string): string;
