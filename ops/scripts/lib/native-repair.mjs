// ensure-native for an installed release artifact, recorded like the core's own artifact install
// (lib/versions.mjs installArtifact): when it replaces better-sqlite3's binary (a Node whose ABI
// differs from the build's), the new file's digest goes into the install receipt's `repaired`, so
// the folder still verifies against its release (doctor, reuse, a checked rollback to it).
//
// Only a change this run made is recorded, and only when the binary before it was the release's own
// or an already recorded repair: a file changed by anything else stays a change.
// Imports only Node's built-ins and release-artifact.mjs: start-dashboard.mjs loads it statically.
import fs from 'node:fs';
import path from 'node:path';
import { RECEIPT_FILE, readManifest, sha256File } from './release-artifact.mjs';

/** The one native file ensure-native may replace (lib/doctor-artifact.mjs REPAIRABLE_NATIVE). */
const NATIVE = 'node_modules/better-sqlite3/build/Release/better_sqlite3.node';

const digest = (file) => { try { return sha256File(file); } catch { return null; } };

/**
 * Run `run()` (ensure-native for `core`; returns its exit status) and record a replaced binary in the
 * receipt. A core without a receipt (a source tree) only runs it. Returns { status, recorded, note }.
 */
export function ensureNativeRecorded(core, run) {
  const receiptFile = path.join(core, RECEIPT_FILE);
  const file = path.join(core, ...NATIVE.split('/'));
  let receipt = null;
  try { receipt = JSON.parse(fs.readFileSync(receiptFile, 'utf8')); } catch { /* no receipt: not an installed artifact */ }
  const before = receipt ? digest(file) : null;
  const status = run();
  if (!receipt || status !== 0) return { status, recorded: false, note: null };
  const after = digest(file);
  if (!after || after === before) return { status, recorded: false, note: null };
  let shipped = null;
  try { shipped = readManifest(core).files?.find((f) => f.path === NATIVE)?.sha256 ?? null; } catch { /* no manifest */ }
  const known = [shipped, receipt.repaired?.[NATIVE]].filter(Boolean);
  if (!known.includes(before)) return { status, recorded: false, note: `${NATIVE} was not the release's before the repair; the repair is not recorded` };
  const next = { ...receipt, repaired: { ...(receipt.repaired ?? {}), [NATIVE]: after } };
  const tmp = `${receiptFile}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`);
  fs.renameSync(tmp, receiptFile);
  return { status, recorded: true, note: null };
}
