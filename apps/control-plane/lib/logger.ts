// Leveled backend logger, one line per message: [time] LEVEL [scope] message {meta as JSON}. LOG_LEVEL sets the threshold; default "info".

export type LogLevel = "debug" | "info" | "warn" | "error";
export type LogMeta = Record<string, unknown>;

const LEVELS: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const THRESHOLD: number =
  LEVELS[(process.env.LOG_LEVEL || "info").toLowerCase() as LogLevel] ?? LEVELS.info;

function emit(level: LogLevel, scope: string, msg: string, meta?: LogMeta): void {
  if (LEVELS[level] < THRESHOLD) return;
  const t = new Date().toISOString().slice(11, 23); // HH:MM:SS.mmm
  const tag = scope ? `[${scope}]` : "";
  const m = meta && Object.keys(meta).length ? " " + JSON.stringify(meta) : "";
  const line = `${t} ${level.toUpperCase().padEnd(5)} ${tag} ${msg}${m}`;
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export const makeLogger = (scope = "") => ({
  debug: (msg: string, meta?: LogMeta) => emit("debug", scope, msg, meta),
  info: (msg: string, meta?: LogMeta) => emit("info", scope, msg, meta),
  warn: (msg: string, meta?: LogMeta) => emit("warn", scope, msg, meta),
  error: (msg: string, meta?: LogMeta) => emit("error", scope, msg, meta),
});
