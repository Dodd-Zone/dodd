// What was made of a small file, used again while the file is the same. A page of the dashboard asks for the same
// records many times over, and opening some hundred files each time takes seconds on Windows, during which the
// dashboard answers nobody else. Asking for a file's dates still happens on every call, so nothing here gets old.
//
// Plain ESM, like presence.mjs, which gets it passed in by who asks often: a hook doesn't load it. Types in file-memory.d.mts.
import fs from 'node:fs';

/** A file changed this shortly before it was read is not kept: a second save in the same tick of the file system's
 *  clock (2 seconds on the coarsest) would leave its dates as they are. */
export const SETTLED_MS = 2000;

/** A file's dates, size and identity, and when it last changed; undefined when they can't be read. The change date
 *  (ctime) and the file number also catch a file put in place with an old modification date. */
export function stampOf(file) {
  try {
    const s = fs.statSync(file, { bigint: true });
    return { stamp: `${s.mtimeNs} ${s.ctimeNs} ${s.size} ${s.ino} ${s.dev}`, changed: Number(s.mtimeMs > s.ctimeMs ? s.mtimeMs : s.ctimeMs) };
  } catch {
    return undefined;
  }
}

/** The dashboard's startup code and its pages are separate bundles, so what they share hangs on globalThis.
 *  `kinds`: by what is made of the files, then by folder, then by name. `clockLead`: the furthest the wall clock has
 *  run ahead of the process's steady clock. */
const MEMORY = Symbol.for('dodd.file-memory');
const memory = (globalThis[MEMORY] ??= { kinds: new Map(), clockLead: -Infinity });

/** A clock set back can give a later save the dates of an earlier one, so nothing kept from before is used. */
function forgetAfterClockStepBack() {
  const lead = Date.now() - performance.now();
  if (lead < memory.clockLead - 500) {
    memory.kinds.clear();
    memory.clockLead = lead;
  } else memory.clockLead = Math.max(memory.clockLead, lead);
}

/**
 * A reader for the files of one folder. `make(file)` reads a file and says what to keep of it; what it throws is thrown
 * on, and never kept. The caller gets the kept value itself and must not change it. `done()` forgets the files that were
 * not asked for since the reader was made: they are gone, or no longer wanted. So are the folders that are gone, when a new one comes.
 */
export function folderMemory(kind, folder) {
  forgetAfterClockStepBack();
  const ofKind = memory.kinds.get(kind) ?? new Map();
  memory.kinds.set(kind, ofKind);
  const known = ofKind.get(folder);
  const kept = new Map();
  return {
    read(file, make) {
      // Both taken before the read: a file replaced meanwhile then no longer matches what is kept for it.
      const readAt = Date.now();
      const now = stampOf(file);
      const hit = known?.get(file);
      if (hit && hit.stamp === now?.stamp) {
        kept.set(file, hit);
        return hit.value;
      }
      const value = make(file);
      if (now && readAt - now.changed >= SETTLED_MS) kept.set(file, { stamp: now.stamp, value });
      return value;
    },
    done() {
      if (!ofKind.has(folder)) for (const other of ofKind.keys()) if (!fs.existsSync(other)) ofKind.delete(other);
      if (kept.size) ofKind.set(folder, kept);
      else ofKind.delete(folder);
    },
  };
}
