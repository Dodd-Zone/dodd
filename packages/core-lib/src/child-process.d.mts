import type * as cp from "node:child_process";

/** What the shared start takes besides node's own options. */
export interface ChildSettings {
  /** Which program it is, when the command does not say it: "claude", "codex", "gh", "dodd" (a script of the core). */
  program?: string;
  /** Names of variables the program needs besides its own. */
  needs?: Iterable<string>;
}

type Sync = {
  (command: string, args: readonly string[], options: cp.SpawnSyncOptionsWithStringEncoding & ChildSettings): cp.SpawnSyncReturns<string>;
  (command: string, options: cp.SpawnSyncOptionsWithStringEncoding & ChildSettings): cp.SpawnSyncReturns<string>;
  (command: string, args?: readonly string[], options?: cp.SpawnSyncOptions & ChildSettings): cp.SpawnSyncReturns<string | Buffer>;
};
type ExecFileSync = {
  (command: string, args: readonly string[], options: cp.ExecFileSyncOptionsWithStringEncoding & ChildSettings): string;
  (command: string, args?: readonly string[], options?: cp.ExecFileSyncOptions & ChildSettings): string | Buffer;
};
type Spawn = {
  (command: string, args: readonly string[], options: cp.SpawnOptionsWithStdioTuple<cp.StdioNull, cp.StdioPipe, cp.StdioPipe> & ChildSettings): cp.ChildProcessByStdio<null, import("node:stream").Readable, import("node:stream").Readable>;
  (command: string, args: readonly string[], options: cp.SpawnOptionsWithStdioTuple<cp.StdioPipe, cp.StdioPipe, cp.StdioNull> & ChildSettings): cp.ChildProcessByStdio<import("node:stream").Writable, import("node:stream").Readable, null>;
  (command: string, args: readonly string[], options: cp.SpawnOptionsWithoutStdio & ChildSettings): cp.ChildProcessWithoutNullStreams;
  (command: string, args?: readonly string[], options?: cp.SpawnOptions & ChildSettings): cp.ChildProcess;
};
type ExecFile = {
  (command: string, args: readonly string[], options: cp.ExecFileOptionsWithStringEncoding & ChildSettings, callback: (error: cp.ExecFileException | null, stdout: string, stderr: string) => void): cp.ChildProcess;
  (command: string, args: readonly string[], callback: (error: cp.ExecFileException | null, stdout: string, stderr: string) => void): cp.ChildProcess;
  __promisify__(command: string, args?: readonly string[], options?: cp.ExecFileOptions & ChildSettings): Promise<{ stdout: string; stderr: string }>;
};

export const spawn: Spawn;
export const spawnSync: Sync;
export const execFile: ExecFile;
export const execFileSync: ExecFileSync;

export const RESERVED_PREFIXES: readonly string[];
/** The variable that tells a run which names were taken out when Dodd started. */
export const WITHHELD: string;
export function holdsSecret(name: string, value?: string): boolean;
export function programOf(command: string): string;
export interface ChildEnvOptions {
  env?: NodeJS.ProcessEnv;
  program?: string;
  needs?: Iterable<string>;
  secret?: Iterable<string>;
  cwd?: string;
  inherited?: NodeJS.ProcessEnv | null;
}
export function childEnv(options?: ChildEnvOptions): { env: NodeJS.ProcessEnv; removed: string[] };
export function wholeEnv(env?: NodeJS.ProcessEnv): NodeJS.ProcessEnv;
export function moduleNeeds(moduleDir: string, options?: { env?: NodeJS.ProcessEnv; names?: string[]; files?: string[]; texts?: string[] }): string[];
export function installedNeeds(moduleRoots: string[], workspace: string, options?: { env?: NodeJS.ProcessEnv }): string[];
export function restartEnv(moduleRoots: string[], workspace: string, env?: NodeJS.ProcessEnv): NodeJS.ProcessEnv;
export function packToolNeeds(moduleRoots: string[], options?: { env?: NodeJS.ProcessEnv }): string[];
