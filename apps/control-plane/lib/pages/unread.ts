import fs from "node:fs";
import path from "node:path";
import { CONTENT_ROOT } from "@/lib/config";

/** Why a folder can't be listed. One that isn't there can: nothing is in it. Some stores take a folder they may not look at for none. */
export function whyUnread(...at: string[]): string | null {
  try {
    fs.readdirSync(path.join(CONTENT_ROOT, ...at));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") return `The folder content/${at.join("/")} can't be read. Check who may open it, then retry.`;
  }
  return null;
}
