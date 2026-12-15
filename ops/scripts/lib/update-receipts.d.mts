export interface InstalledRevision { name: string; dir: string; version: string | null; revision: string | null; }
export interface CliUpgradeReceipt {
  schema: 1;
  source: 'cli';
  state: 'updated' | 'up-to-date' | 'failed' | 'cancelled';
  at: string;
  startedAt: string;
  parentAttempt: string | null;
  before: InstalledRevision[];
  after: InstalledRevision[];
  log: string;
  error?: string | null;
}
export function writeReceiptAtomic(file: string, body: object | string): void;
export function installedRevision(dir: string, name?: string): InstalledRevision;
export function recordCliUpgrade(stateDir: string, receipt: Omit<CliUpgradeReceipt, 'schema' | 'source' | 'log'>, output?: string): CliUpgradeReceipt;
export function readCliUpgrade(stateDir: string): CliUpgradeReceipt | null;
export function cliSupersedesUpdate(update: {state: string; at: string} | null, cli: CliUpgradeReceipt | null, installed: InstalledRevision[]): boolean;
export function updateSupersedesCliFailure(update: {state: string; at: string} | null, cli: CliUpgradeReceipt | null): boolean;
/** <state>/updates/status.json as ops/scripts/update.mjs writes it; its other fields are the dashboard's UpdateStatus. */
export interface UpdateStatusFile { state: string; at: string; [key: string]: unknown; }
export function readUpdateStatus(stateDir: string): UpdateStatusFile | null;
export function updateOutcome(stateDir: string, installed: InstalledRevision[]): {
  update: UpdateStatusFile | null;
  cli: CliUpgradeReceipt | null;
  updateSuperseded: boolean;
  cliSuperseded: boolean;
};
