// One private JSON file under the workspace state folder, for owner grants
// (pack-grants.json, project-grants.json): a regular file with one link and private mode,
// ignored by Git, read without following a link, and written under a lock with a
// revision check and an atomic replace. Its callers own the document's schema.
import { spawnSync } from "@dodd/core-lib/child-process";
import { createHash } from "node:crypto";
import {
  closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync, type BigIntStats,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { writeFileAtomic } from "@dodd/core-lib/fs-atomic";
import { stateDirOf } from "@dodd/core-lib/legacy-names";
import { dead, ELSEWHERE, place } from "@dodd/core-lib/lock-owner";
import { releaseLock, takeLock } from "@dodd/core-lib/locks";
import { installedTaskWorkspace } from "./installed-actions.ts";

/** What a person reads when the lock of `file` is held. */
export const grantsBusy = (file: string) =>
  `another change of ${file} is being saved, or one was interrupted. Try again. If it stays and no Dodd runs here, ${ELSEWHERE}, it is safe to delete .dodd/locks/${file.replace(/\.json$/, "")}.lock`;

export class PrivateStoreError extends Error {
  constructor(readonly code: "invalid" | "conflict" | "busy") {
    super(code);
  }
}

/** With whole numbers: a file's number can need all 64 bits, and rounded ones make two files look the same. */
function inspect(path: string) {
  try { return lstatSync(path, { bigint: true }); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

type Location = { root: string; stateDir: string; key: string };

function storage(workspaceRoot: string): Location | null {
  const root = realpathSync.native(workspaceRoot);
  const path = stateDirOf(root);
  const stat = inspect(path);
  if (!stat) return null;
  // An alias to the workspace root is fine. The state directory itself must
  // belong to this workspace so a writer cannot redirect grants elsewhere.
  if (!stat.isDirectory() || inspect(join(path, ".git"))) throw new PrivateStoreError("invalid");
  const { paths, key } = installedTaskWorkspace(root);
  const physical = inspect(paths.stateDir);
  if (dirname(paths.stateDir) !== root || !physical?.isDirectory() ||
      physical.dev !== stat.dev || physical.ino !== stat.ino) throw new PrivateStoreError("invalid");
  return { root, stateDir: paths.stateDir, key };
}

function validFile(stat: BigIntStats, limit: number) {
  return stat.isFile() && stat.nlink === 1n && stat.size <= limit &&
    (process.platform === "win32" || (stat.mode & 0o077n) === 0n);
}

function readBytes(path: string, limit: number) {
  const before = inspect(path);
  if (!before) return null;
  if (!validFile(before, limit)) throw new PrivateStoreError("invalid");
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const opened = fstatSync(fd, { bigint: true });
    if (!validFile(opened, limit) || opened.dev !== before.dev || opened.ino !== before.ino) {
      throw new PrivateStoreError("invalid");
    }
    const bytes = Buffer.alloc(Number(opened.size) + 1);
    let length = 0;
    while (length < bytes.length) {
      const n = readSync(fd, bytes, length, bytes.length - length, null);
      if (!n) break;
      length += n;
    }
    const after = fstatSync(fd, { bigint: true });
    if (length !== Number(opened.size) || after.size !== opened.size || after.mtimeNs !== opened.mtimeNs) {
      throw new PrivateStoreError("invalid");
    }
    return bytes.subarray(0, length);
  } finally { closeSync(fd); }
}

// Same fail-closed write rule as machine.yaml. Git must confirm the artifact
// and lock directory are ignored, or that the selected state has no Git repo.
function requireIgnored({ root, stateDir }: Location, name: string) {
  // A caller's Git index, repository or discovery overrides cannot stand in
  // for the repository containing this state directory.
  const env = Object.fromEntries(Object.entries(process.env)
    .filter(([key]) => !key.toUpperCase().startsWith("GIT_")));
  const result = spawnSync("git", ["-C", root, "check-ignore", "-q", "--", `${basename(stateDir)}/${name}`], {
    encoding: "utf8", windowsHide: true, env: { ...env, LC_ALL: "C" } as unknown as NodeJS.ProcessEnv,
  });
  if (result.status !== 0 && !(result.status === 128 && result.stderr?.includes("not a git repository"))) {
    throw new PrivateStoreError("invalid");
  }
}

export const revisionOf = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");

/**
 * `file` under the workspace state folder, at most `limit` bytes. `read` returns the bytes
 * and the workspace key (null bytes when there is no file). `commit` re-reads under the
 * lock, refuses a revision other than `ifRevision` (`conflict`), and writes the text that
 * `change` returns; null from `change` writes nothing. Errors are PrivateStoreError.
 */
export function openPrivateJsonStore(workspaceRoot: string, file: string, limit: number) {
  const lockName = `${file.replace(/\.json$/, "")}.lock`;
  function read(): { key: string | null; bytes: Buffer | null; revision: string | null } {
    try {
      const location = storage(workspaceRoot);
      if (!location) return { key: null, bytes: null, revision: null };
      const bytes = readBytes(join(location.stateDir, file), limit);
      if (bytes) requireIgnored(location, file);
      return { key: location.key, bytes, revision: bytes ? revisionOf(bytes) : null };
    } catch { throw new PrivateStoreError("invalid"); }
  }
  /**
   * `prepare(key)` runs before the lock (its errors are `invalid`). Under the lock, `validate`
   * checks the stored document first (a damaged file is `invalid`, not `conflict`), then the
   * revision, then `change`.
   */
  function commit<P>(ifRevision: string | null, prepare: (key: string) => P,
    change: (prepared: P, bytes: Buffer | null, key: string) => string | null, absentNoop: (prepared: P) => boolean,
    validate: (bytes: Buffer | null, key: string) => void = () => {}):
    { revision: string | null; bytes: Buffer | null; key: string } {
    try {
      const location = storage(workspaceRoot);
      if (!location) throw new PrivateStoreError(ifRevision === null ? "invalid" : "conflict");
      const { stateDir, key } = location;
      let prepared: P;
      try { prepared = prepare(key); } catch { throw new PrivateStoreError("invalid"); }
      if (absentNoop(prepared) && ifRevision === null && !inspect(join(stateDir, file))) return { revision: null, bytes: null, key };
      requireIgnored(location, file);
      requireIgnored(location, "locks/");
      requireIgnored(location, `locks/${lockName}`);
      const lockDir = join(stateDir, "locks");
      const lockStat = inspect(lockDir);
      if (lockStat && !lockStat.isDirectory()) throw new PrivateStoreError("invalid");
      const lock = join(lockDir, lockName);
      const existingLock = inspect(lock);
      if (existingLock && !existingLock.isFile()) throw new PrivateStoreError("invalid");
      // Grants: only a holder of this very system that no longer runs is taken over, as for knowledge updates.
      if (!takeLock(lock, { pid: process.pid, at: place() }, { isStale: dead }).ok) throw new PrivateStoreError("busy");
      try {
        const bytes = readBytes(join(stateDir, file), limit);
        try { validate(bytes, key); } catch { throw new PrivateStoreError("invalid"); }
        const revision = bytes ? revisionOf(bytes) : null;
        if (revision !== ifRevision) throw new PrivateStoreError("conflict");
        const text = change(prepared, bytes, key);
        if (text === null) return { revision, bytes, key };
        if (Buffer.byteLength(text) > limit) throw new PrivateStoreError("invalid");
        const now = storage(workspaceRoot);
        if (now?.key !== key || now.stateDir !== stateDir) throw new PrivateStoreError("invalid");
        writeFileAtomic(join(stateDir, file), text, "utf8", 0o600);
        return { revision: revisionOf(text), bytes: Buffer.from(text), key };
      } finally { releaseLock(lock); }
    } catch (error) {
      if (error instanceof PrivateStoreError) throw error;
      throw new PrivateStoreError("invalid");
    }
  }
  return Object.freeze({ read, commit });
}
