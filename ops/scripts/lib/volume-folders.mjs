// Check only direct children of a scan root. A nested folder with the same
// name can be ordinary project data.
const reserved = new Set(['system volume information', '$recycle.bin', '_devdrive-check']);
export const isVolumeFolder = (name) => reserved.has(name.toLowerCase());
