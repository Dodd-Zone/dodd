// Types for the part of codex-toml.mjs the dashboard imports (apps/control-plane/lib/data/outside-schedules.ts and first-steps.ts).
/** The key = value lines of lines[from, to); `unreadable` names what it couldn't read. */
export function readKeyValues(lines: string[], from: number, to: number): { values: Record<string, unknown>; unreadable: string[] };
/** Every table header outside multi-line strings. */
export function tomlHeaders(lines: string[]): { index: number }[];
/** One table with its sub-tables; `values` is empty when it isn't there. */
export function readTable(text: string, tablePath: string[]): { found: boolean; values: Record<string, unknown> };
