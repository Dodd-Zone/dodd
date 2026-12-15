export function parseGhAccounts(value: string | null | undefined): Map<string, string>;
export function ghTargetOwner(args: readonly string[] | null | undefined): string | null;
export function ghEnvFor(args: readonly string[], env?: NodeJS.ProcessEnv, runToken?: (account: string) => string): NodeJS.ProcessEnv;
export interface GhAccountLabel {
  /** Who runs as the account, for the error message ("Proposals"). */
  who: string;
  /** The setting(s) that name it. */
  setting: string;
}
export function ghEnvAsUser(user: string, env?: NodeJS.ProcessEnv, runToken?: (user: string) => string, label?: GhAccountLabel): NodeJS.ProcessEnv;
export const PROPOSALS_LABEL: GhAccountLabel;
export function proposalsGhUser(workspaceConfig: { modules?: Record<string, { config?: Record<string, unknown> } | undefined> } | null | undefined, env?: NodeJS.ProcessEnv): string | null;
export function ghEnvStrict(
  args: readonly string[],
  opts?: { user?: string | null; env?: NodeJS.ProcessEnv; runToken?: (user: string) => string; label?: GhAccountLabel },
): NodeJS.ProcessEnv;
export function repoFromRemoteUrl(url: string | null | undefined): string | null;
export function resetGhTokens(): void;
