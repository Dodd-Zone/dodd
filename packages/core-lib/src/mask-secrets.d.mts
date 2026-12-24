/** The text with every secret replaced by mark(id), "•••" without one. `id` is null for a value found by the name before it. */
/** With { ids: true }, for a log of work, a commit id behind "at" and the id of a thread stay readable. */
export function maskSecrets(text: string, mark?: (id: string | null) => string, options?: { ids?: boolean }): string;
