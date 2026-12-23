// Git for the made-up repositories of the fixtures.
import { execFileSync } from "node:child_process";

/** What tells git to work somewhere else than in its folder. Inside a git hook they are set, and lead to the repository of the hook. */
const ELSEWHERE = ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_NAMESPACE", "GIT_PREFIX"];

/** Runs git in `dir` and in no other repository, as a made-up person and unsigned. */
export function ownGit(dir, args, env = {}) {
  const own = { ...process.env, ...env };
  // Windows takes the names in any case.
  for (const name of Object.keys(own)) if (ELSEWHERE.includes(name.toUpperCase())) delete own[name];
  execFileSync("git", ["-c", "user.name=Avery Lane", "-c", "user.email=fixture", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", ...args], { cwd: dir, env: own, stdio: "ignore", windowsHide: true });
}
