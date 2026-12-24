// Leveled backend logger. LOG_LEVEL env var controls threshold; default 'info'.
// Pretty single-line output: [time] LEVEL [scope] message  {meta-json}

// Log level names supported by the logger.
export type LogLevel = "debug" | "info" | "warn" | "error";

// Numeric thresholds keyed by level name.
export interface Levels {
  debug: number;
  info: number;
  warn: number;
  error: number;
}

// Optional structured metadata appended as JSON to a log line.
export type LogMeta = Record<string, unknown>;

// The logger surface returned by makeLogger.
export interface Logger {
  debug: (msg: string, meta?: LogMeta) => void;
  info: (msg: string, meta?: LogMeta) => void;
  warn: (msg: string, meta?: LogMeta) => void;
  error: (msg: string, meta?: LogMeta) => void;
  scope: (s: string) => Logger;
}

const LEVELS: Levels = { debug: 10, info: 20, warn: 30, error: 40 };
const THRESHOLD: number =
  LEVELS[(process.env.LOG_LEVEL || "info").toLowerCase() as LogLevel] ?? LEVELS.info;

function fmt(level: LogLevel, scope: string, msg: string, meta?: LogMeta): string {
  const t = new Date().toISOString().slice(11, 23); // HH:MM:SS.mmm
  const tag = scope ? `[${scope}]` : "";
  const m = meta && Object.keys(meta).length ? " " + JSON.stringify(meta) : "";
  return `${t} ${level.toUpperCase().padEnd(5)} ${tag} ${msg}${m}`;
}

function emit(level: LogLevel, scope: string, msg: string, meta?: LogMeta): void {
  if (LEVELS[level] < THRESHOLD) return;
  const line = fmt(level, scope, msg, meta);
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export function makeLogger(scope = ""): Logger {
  return {
    debug: (msg, meta) => emit("debug", scope, msg, meta),
    info: (msg, meta) => emit("info", scope, msg, meta),
    warn: (msg, meta) => emit("warn", scope, msg, meta),
    error: (msg, meta) => emit("error", scope, msg, meta),
    scope: (s) => makeLogger(scope ? `${scope}:${s}` : s),
  };
}

export { LEVELS, THRESHOLD };
