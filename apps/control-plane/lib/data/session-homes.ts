// A harness home that is there but cannot be read, told apart from one that is
// not there. The first must show as "could not read", never as an empty week;
// the second is just a harness the owner does not use.
//
// Plain fs, no "server-only": the selftest drives it with temp folders.

import fs from "node:fs";
import path from "node:path";

const codeOf = (err: unknown) => (err as NodeJS.ErrnoException)?.code;

/** `home` exists and its transcript folder (`sub`, relative) cannot be listed: not a folder, a transcript folder that is a file, or one the process may not read. Only what is not there is no failure. */
export function homeUnreadable(home: string, sub: string): boolean {
  try {
    if (!fs.statSync(home).isDirectory()) return true;
  } catch (err) {
    return codeOf(err) !== "ENOENT" && codeOf(err) !== "ENOTDIR";
  }
  try {
    fs.readdirSync(path.join(home, sub));
    return false;
  } catch (err) {
    return codeOf(err) !== "ENOENT";
  }
}
