// Types for @dodd/activation (the implementation is plain ESM in the .mjs files). See docs/activation.md.

export type GroupKind = "skill" | "check" | "view";
export type ProblemCode = "linked-member" | "binary-member" | "member-too-large" | "too-many" | "too-large" | "case-collision" | "bad-path" | "bad-command" | "missing-member" | "bad-entry";
export type ErrorCode = "browser-only" | "stale" | "paused" | "exists" | "invalid" | "busy" | "unavailable" | "not-found" | "bad-request";

export class ActivationError extends Error {
  code: ErrorCode;
  /** For `invalid`: the problem code. */
  detail?: string;
  constructor(code: ErrorCode, message: string, detail?: string);
}

export interface Member { path: string; sha256: string; bytes: number }
export interface CheckCommand { label: string; command: string }

/** One approved revision of a group, as state.json holds it. */
export interface Revision {
  revision: number;
  digest: string;
  bytes: number;
  members?: Member[];
  commands?: CheckCommand[];
  approvedAt: string;
  receipt: string;
  origin: "baseline" | "approve" | "restore";
}
export interface GroupEntry extends Revision { kind: GroupKind; previous: Revision[] }
export interface ActivationState {
  schema: "dodd.activation/1";
  workspace: string;
  changeId: string;
  baselineAt: string;
  groups: Record<string, GroupEntry>;
}
export type ReadResult = { status: "none" } | { status: "ok"; state: ActivationState } | { status: "corrupt"; error: string };

/** A captured working group. `digest` is null when `problem` is set. */
export interface CapturedGroup {
  kind: GroupKind;
  key: string;
  digest: string | null;
  bytes: number;
  members?: (Omit<Member, "sha256"> & { sha256: string | null; buf: Buffer | null })[];
  commands?: CheckCommand[];
  problem: ProblemCode | null;
}

export const STATE_SCHEMA: "dodd.activation/1";
export const PAUSED_LINE: string;
export const GROUP_KEY: RegExp;
export const SKILL_NAME: RegExp;
export const CHECK_LABEL: RegExp;
export const LIMITS: Readonly<{ memberBytes: number; members: number; groupBytes: number; history: number; stateBytes: number; commands: number; commandChars: number }>;
export const SKILL_ROOTS: Readonly<Record<"claude" | "agents", { dir: string[]; harness: "claude-code" | "codex" }>>;

export function activationDir(ws: string): string;
export function stateFile(ws: string): string;
export function requestsFile(ws: string): string;
export function objectFile(ws: string, sha256: string): string;
export function workspaceKey(ws: string): string;
export function sha256(data: string | Buffer): string;
export function canonical<T>(value: T): T;
export function groupDigest(group: { kind: GroupKind; key: string; members?: { path: string; sha256: string | null; bytes: number }[]; commands?: CheckCommand[] }): string;
export function writeFileAtomic(file: string, data: string | Buffer): void;
export function withLock<T>(ws: string, fn: () => T, options?: { waitMs?: number }): T;
export function readActivation(ws: string): ReadResult;
/** requests.json (restore requests, observed checks) is there but can't be read; pendingGroups then lists none of them. */
export function requestsDamaged(ws: string): boolean;
export function stateProblem(value: unknown, workspaceKey: string): string | null;
export function readObject(ws: string, sha256: string): Buffer | null;
export function putObject(ws: string, sha256: string, buf: Buffer): boolean;
export function memberPathProblem(path: string): "bad-path" | null;
export function groupFromMembers(kind: GroupKind, key: string, files: { path: string; buf: Buffer | null; bytes?: number }[], problem?: ProblemCode | null): CapturedGroup;
export function captureFolder(kind: GroupKind, key: string, dir: string, options?: { afterRead?: () => void }): CapturedGroup | null;
export function skillFolder(ws: string, key: string): string | null;
export function scanSkills(ws: string): {
  groups: { key: string; root: "claude" | "agents"; name: string; dir: string }[];
  held: { key: string; root: "claude" | "agents"; name: string; reason: "alias" | "outside-root" }[];
};

export function groupFolder(ws: string, key: string): string | null;
export function checkGroup(key: string, commands: unknown): CapturedGroup;
export function workingGroup(ws: string, key: string): CapturedGroup | null;
export function isTombstone(rev: Revision): boolean;
export function effectiveDigest(entry: GroupEntry | undefined | null): string | null;

export interface Receipt {
  schema: "dodd.activation-receipt/1";
  id: string;
  at: string;
  action: "baseline" | "approve" | "restore";
  group: string;
  kind: GroupKind;
  from: { revision: number; digest: string } | null;
  to: { revision: number; digest: string } | null;
  members?: { path: string; change: "added" | "changed" | "removed" | "same"; sha256: string }[];
  via: "dashboard";
}
export function receiptsOf(key: string, entry: GroupEntry | undefined): Receipt[];
export function listReceipts(ws: string): Receipt[];

export type PendingState = "new" | "change" | "removal" | "invalid" | "damaged" | "restore";
export interface MemberRow {
  path: string;
  change: "added" | "changed" | "removed" | "same";
  approvedSha256: string | null;
  currentSha256: string | null;
  bytes: number;
  /** With `withText`, for every member that is not `same`. */
  approvedText?: string | null;
  currentText?: string | null;
}
export interface PendingGroup {
  group: string;
  kind: GroupKind;
  state: PendingState;
  /** `effectiveDigest` is what approveGroup takes as expectedApprovedDigest (null for none, a removal or damage); approveRestore takes `digest` (the recorded revision, a removal included). */
  approved: { revision: number; digest: string; effectiveDigest: string | null; approvedAt: string; origin: Revision["origin"] } | null;
  /** `digest` is what an approval sends as expectedCurrentDigest (null when the group is gone). */
  current: { digest: string | null; problem: string | null; bytes: number } | null;
  members?: MemberRow[];
  commands?: { approved: CheckCommand[]; current: CheckCommand[] };
  restore?: { toRevision: number; requestedAt: string; targetDigest: string | null; available: boolean };
  history: Receipt[];
}
export function pendingGroups(ws: string, options?: { withText?: boolean }): {
  status: "ok" | "none" | "corrupt";
  error?: string;
  groups: PendingGroup[];
  held: { key: string; name: string; reason: string }[];
};

export interface ApproveResult {
  group: string;
  revision: number;
  digest: string;
  receipt: string;
  alreadyApproved: boolean;
  /** Set when the approval happened but a delivered copy could not be rebuilt yet (the next sync rebuilds it). */
  problems?: OutputProblem[];
}
type Hooks = { now?: Date; fault?: (step: string) => void };
export function approveGroup(ws: string, args: { group: string; expectedCurrentDigest: string | null; expectedApprovedDigest: string | null; afterRead?: () => void } & Hooks): ApproveResult;
export function headSkillGroups(ws: string): Map<string, CapturedGroup & { oids: Map<string, string> }> | null;
export function committedAsWorking(ws: string, head: Map<string, CapturedGroup & { oids: Map<string, string> }>, candidates: { key: string; rel: string; working: CapturedGroup | null }[]): Set<string>;
export function currentSetPreview(ws: string): {
  source: "head" | "files";
  approve: { group: string; kind: GroupKind; digest: string; bytes: number; count: number; uncommitted: boolean; commands?: CheckCommand[] }[];
  waiting: { group: string; reason: string }[];
  groups: Map<string, CapturedGroup>;
};
export function approveCurrentGroups(ws: string, args: { expected: Record<string, string>; replaceDamaged?: boolean } & Hooks): { approved: string[]; waiting: { group: string; reason: string }[]; source: "head" | "files"; problems?: OutputProblem[] };
export function requestRestore(ws: string, args: { group: string; toRevision: number; now?: Date }): { group: string; toRevision: number };
export function approveRestore(ws: string, args: { group: string; toRevision: number; expectedApprovedDigest: string; expectedTargetDigest: string } & Hooks): ApproveResult;

/** group "*": the copies could not be checked at all (busy, a linked store folder, an error); keep what was delivered. */
export type OutputProblem = { group: string; code: "damaged" | "stale-output" | "tampered-output" | "busy" | "error"; error?: string };
export function outDir(ws: string, root: "claude" | "agents", name: string): string;
export function materializeLocked(ws: string, options?: { rename?: (from: string, to: string) => void }): { changed: string[]; problems: OutputProblem[] };
export function ensureMaterialized(ws: string, options?: { rename?: (from: string, to: string) => void; waitMs?: number }): { changed: string[]; problems: OutputProblem[] };
export function verifyOutputs(ws: string): { problems: OutputProblem[] };
export function collectGarbageLocked(ws: string): { removed: number };
export function collectGarbage(ws: string): { removed: number };
export function viewKey(project: string): string;
export function viewProject(key: string): string | null;
export function viewFolder(ws: string, key: string): string | null;
export function scanViews(ws: string): { groups: { key: string; project: string; dir: string }[]; held: { key: string; name: string; reason: string }[]; unread: string[] };
/** `view:<KEY>/page/<id>`: the script that makes a project's own page (ui.nav[].renew), with how it is started in the member START. */
export function pageKey(project: string, id: string): string;
export function isPage(key: string): boolean;
export const START: string;
export function capturePage(ws: string, key: string): CapturedGroup | null;
export function scanPages(ws: string): string[];
export type ApprovedView =
  | { status: "none" | "corrupt" | "unapproved" | "damaged" }
  | { status: "ok"; digest: string; bytes: number; members: Member[]; read(path: string): Buffer | null };
export function approvedView(ws: string, project: string): ApprovedView;
export function approvedSkills(ws: string, args: { harness: "claude-code" | "codex" }): {
  status: "ok" | "none" | "corrupt";
  skills: { name: string; dir: string; digest: string; revision: number }[];
  held: { name: string; reason: string }[];
  problems: OutputProblem[];
};

export type CheckPin =
  | { run: true; commands: CheckCommand[]; state: "match" | "differs"; digest: string }
  | { run: false; state: "new" | "paused" | "damaged" };
export function observeCheck(ws: string, args: { key: string; commands: CheckCommand[]; now?: Date }): { recorded: boolean; state: "match" | "differs" | "new" | "invalid" };
export function approvedCheck(ws: string, args: { key: string; commands: CheckCommand[] }): CheckPin;
export function forgetCheck(ws: string, args: { key: string }): { forgot: boolean };
