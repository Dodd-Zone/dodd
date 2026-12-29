export function windowsPowerShell(): string;
export function findGh(options?: { env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform; cwd?: string }): string | null;
export function ghStart(env?: NodeJS.ProcessEnv): { command: string; cwd: string };
