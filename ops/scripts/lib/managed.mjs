// Folders whose bytes something else vouches for: Dodd's bulk rewrites (migrations,
// the link rewriting of move-content.mjs) leave them alone, because editing a file
// there, even only its line endings or a link, breaks that check.
// - Another tool's folder: the Operating Brain keeps digests of its AGENTS.md and
//   wiki in .operating-brain/.
// - A checksummed bundle: a folder holding SHA256SUMS (or SHA1SUMS, MD5SUMS, a
//   *.sha256 / *.md5 file) lists digests of the files beside and below it, as an
//   imported research bundle does.

export const MANAGED_MARKERS = ['.operating-brain'];
export const CHECKSUM_FILE = /^(sha(1|256|512)sums|md5sums)(\.txt)?$|\.(sha(1|256|512)|md5)$/i;

/** True when a folder's entries (fs.Dirent[]) mark it as another tool's or as a checksummed bundle. */
export const isManagedDir = (entries) =>
  entries.some((e) => (e.isDirectory() && MANAGED_MARKERS.includes(e.name)) || (e.isFile() && CHECKSUM_FILE.test(e.name)));
