import fs from 'node:fs';
import path from 'node:path';

// Only for direct entries of a designated discovery root. When copying user
// data, first verify the workspace itself is a volume root.
const reserved = new Set(['system volume information', '$recycle.bin', '_devdrive-check']);
export const isVolumeFolder = (name) => reserved.has(name.toLowerCase());
export const isAccessDenied = (error) => error?.code === 'EPERM' || error?.code === 'EACCES';

// A mount point: the resolved folder sits on another device than its own parent. A
// link or junction is followed first, so one that leads to an ordinary folder on
// another volume does not make that folder look like a root.
export function isVolumeRoot(dir) {
  const real = fs.realpathSync.native(dir);
  const parent = path.dirname(real);
  return real === parent || fs.statSync(real).dev !== fs.statSync(parent).dev;
}
