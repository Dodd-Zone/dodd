export function onlyFromPath<E extends NodeJS.ProcessEnv>(env?: E, given?: NodeJS.ProcessEnv, platform?: NodeJS.Platform): E;
export function asWithoutDodd<E extends NodeJS.ProcessEnv>(env: E): E;
export function windowsPowerShell(): string;
export function findGh(options?: { env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform; cwd?: string }): string | null;
export function ghStart(env?: NodeJS.ProcessEnv): { command: string; cwd: string };
