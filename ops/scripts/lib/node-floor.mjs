// The Node floor: Dodd targets Node 24 or newer (CI runs 24 and 26). Node 22 still
// starts, so an older Node 22 or 23 gets a warning, never a failure; below 22 the
// built-in node:sqlite the scheduler lease needs is missing, which doctor reports as
// a failure. doctor.mjs and upgrade.mjs share this so the two say the same thing.

export const NODE_FLOOR = 24;
export const NODE_HARD_MIN = 22;

/** { level: 'ok' | 'warn' | 'bad', major, text } for a Node version string (default: this process). */
export function nodeFloor(version = process.versions.node) {
  const major = Number(String(version).split('.')[0]);
  if (!(major >= NODE_HARD_MIN)) {
    return { level: 'bad', major, text: `${version}: Dodd needs Node ${NODE_FLOOR} or newer` };
  }
  if (major < NODE_FLOOR) {
    return { level: 'warn', major, text: `${version}: Dodd targets Node ${NODE_FLOOR} or newer; this version still starts but is no longer tested, so move to Node ${NODE_FLOOR}+ (docs/setup.md)` };
  }
  return { level: 'ok', major, text: version };
}
