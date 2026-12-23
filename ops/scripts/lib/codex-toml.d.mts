// Types for the part of codex-toml.mjs the dashboard imports (apps/control-plane/lib/data/outside-schedules.ts).
/** The key = value lines of lines[from, to); `unreadable` names what it couldn't read. */
export function readKeyValues(lines: string[], from: number, to: number): { values: Record<string, unknown>; unreadable: string[] };
