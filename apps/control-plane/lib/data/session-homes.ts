// A harness home that is there but cannot be read, told apart from one that is
// not there. The first must show as "could not read", never as an empty week;
// the second is just a harness the owner does not use.
//
// Plain fs, no "server-only": the selftest drives it with temp folders.

import fs from "node:fs";
import path from "node:path";

/** `home` exists and its transcript folder (`sub`, relative) cannot be listed: not a folder, a transcript folder that is a file, or one the process may not read. */
export function homeUnreadable(home: string, sub: string): boolean {
  let st: fs.Stats;
  try {
    st = fs.statSync(home);
  } catch {
    return false;
  }
  if (!st.isDirectory()) return true;
  const dir = path.join(home, sub);
  if (!fs.existsSync(dir)) return false;
  try {
    fs.readdirSync(dir);
    return false;
  } catch {
    return true;
  }
}
