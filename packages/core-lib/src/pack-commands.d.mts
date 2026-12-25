import type { Reason } from "./pack-host.mjs";

export interface PackCommand {
  /** The command name: the contribution id. */
  name: string;
  pack: string;
  packDir: string;
  /** The entry script, resolved inside the pack; null when the contribution names none. */
  file: string | null;
  state: "active" | "off";
  reason: Reason | null;
}
export interface PackCommandOptions {
  workspaceRoot: string;
  coreRoot?: string | null;
  coreVersion?: string | null;
  moduleRoots?: string[] | null;
}
export function moduleRootsOf(workspaceRoot: string, coreRoot?: string | null): string[];
export function moduleRootProblems(workspaceRoot: string): string[];
export function moduleCandidates(roots: string[]): { name: string; root: string; aliases: string[] }[];
export function readCoreVersion(coreRoot: string | null | undefined): string | null;
export function isFileInside(file: string, dir: string): boolean;
export function listPackCommands(opts: PackCommandOptions): { commands: PackCommand[]; packs: { id: string; dir: string; kind: string; held: boolean; reason: Reason | null }[]; errors: { job: string; configPath: string; message: string }[] };
export function resolvePackCommand(opts: PackCommandOptions & { name: string; pack?: string | null }):
  | { ok: true; command: PackCommand }
  | { ok: false; code: "not-installed" | "off" | "conflict"; declared: boolean; message: string };
export function runPackCommand(command: PackCommand, args: string[], opts?: { workspaceRoot: string; coreRoot: string; env?: NodeJS.ProcessEnv; stdio?: "inherit" | "pipe" }): number;
