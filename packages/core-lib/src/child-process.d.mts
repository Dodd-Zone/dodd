import type * as cp from "node:child_process";

/** What the shared start takes besides node's own options. */
export interface ChildSettings {
  /** Which program it is, when the command does not say it: "claude", "codex", "gh", "dodd" (a script of the core). */
  program?: string;
  /** Names of variables the program needs besides its own. */
  needs?: Iterable<string> | Needs;
  /** A job or a pack chose the program: what it starts in turn finds its programs as without Dodd. */
  foreign?: boolean;
}

/** `names` were found; `open` are handed on too, because of `why`: a place that could name them can't be read. */
export interface Needs {
  names: string[];
  open: string[];
  why: string[];
  /** Dodd's own names that a setting lists for a job: they stay out, and the job's log says so. */
  refused?: string[];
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
/** Whether it is one of Dodd's own names, which no module, pack or job gets. */
export function reserved(name: string): boolean;
/** The variable that tells a run which names were taken out when Dodd started. */
export const WITHHELD: string;
export const OFF_FOR_WEB: string;
export function holdsSecret(name: string, value?: string): boolean;
export function programOf(command: string): string;
export interface ChildEnvOptions {
  env?: NodeJS.ProcessEnv;
  program?: string;
  needs?: Iterable<string> | Needs;
  secret?: Iterable<string>;
  cwd?: string;
  inherited?: NodeJS.ProcessEnv | null;
  foreign?: boolean;
}
export interface ChildEnv {
  env: NodeJS.ProcessEnv;
  /** Names that were taken out. */
  removed: string[];
  /** Names that nothing asks for, handed on because of `why`. */
  opened: string[];
  why: string[];
}
export function childEnv(options?: ChildEnvOptions): ChildEnv;
export function settingsNotes(who: string, made: Partial<ChildEnv>, because?: string): string[];
export function withWithheld(env: NodeJS.ProcessEnv, removed: string[]): NodeJS.ProcessEnv;
export function andNames(needs: Needs, names: string[]): Needs;
export function wholeEnv(env?: NodeJS.ProcessEnv): NodeJS.ProcessEnv;
export function moduleNeeds(moduleDir: string, options?: { env?: NodeJS.ProcessEnv; names?: string[]; files?: string[]; texts?: string[]; prompts?: string[]; cwds?: string[]; repositories?: string[]; unsure?: string[] }): Needs;
export function installedNeeds(workspace: string, coreRoot?: string | null, options?: { env?: NodeJS.ProcessEnv }): Needs;
export function restartEnv(workspace: string, coreRoot?: string | null, env?: NodeJS.ProcessEnv): NodeJS.ProcessEnv;
export function packToolNeeds(workspace: string, coreRoot?: string | null, options?: { env?: NodeJS.ProcessEnv }): Needs;
