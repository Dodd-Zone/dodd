import fs from 'node:fs';
import path from 'node:path';

// Only for direct entries of a designated discovery root. When copying user
// data, first verify the workspace itself is a volume root.
const reserved = new Set(['system volume information', '$recycle.bin', '_devdrive-check']);
export const isVolumeFolder = (name) => reserved.has(name.toLowerCase());
export const isAccessDenied = (error) => error?.code === 'EPERM' || error?.code === 'EACCES';

export function isVolumeRoot(dir) {
  const root = path.resolve(dir);
  const parent = path.dirname(root);
  return root === parent || fs.statSync(root).dev !== fs.statSync(parent).dev;
}
