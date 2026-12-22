// A workspace whose packs stand in every state of System > Versions and updates. Each pack is a git repository of its own with release
// tags, as an installed pack is. Made-up names only; nothing here has a remote.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const state = (ws, ...rel) => path.join(ws, ".dodd", ...rel);
const put = (file, body) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof body === "string" ? body : `${JSON.stringify(body, null, 2)}\n`);
};
const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
const git = (dir, ...args) => execFileSync("git", ["-C", dir, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", ...args], { stdio: "ignore", windowsHide: true });

/** A pack at `version`; `newer` is a release that its tags know already. */
function pack(ws, id, version, { newer, host = ">=0.41.0 <1.0.0", extra = {} } = {}) {
  const dir = path.join(ws, "packs", id);
  put(path.join(dir, "package.json"), { name: id, version, private: true });
  put(path.join(dir, "dodd.pack.yaml"), `schema: dodd.pack/1\nid: ${id}\nversion: ${version}\npackApi: 1\nhost:\n  core: "${host}"\n`);
  put(path.join(dir, "modules", id, "dodd.module.yaml"), `name: ${id}\n`);
  for (const [rel, text] of Object.entries(extra)) put(path.join(dir, rel), text);
  git(path.dirname(dir), "init", "--quiet", id);
  git(dir, "add", ".");
  git(dir, "commit", "--quiet", "-m", `Release ${version}`);
  git(dir, "tag", `v${version}`);
  if (newer) {
    git(dir, "commit", "--quiet", "--allow-empty", "-m", `Release ${newer}`);
    git(dir, "tag", `v${newer}`);
    git(dir, "checkout", "--quiet", "--detach", `v${version}`);
  }
  return `  - ${dir.replaceAll("\\", "/")}/modules\n`;
}

const checked = (name, latest, over = {}) => ({ kind: name === "dodd-core" ? "core" : "pack", name, current: latest, latest, newer: [], atTag: latest, fetchError: null, ...over });
export const writeCheck = (ws, repos = {}, at = ago(120)) => put(state(ws, "cache", "updates", "release-check.json"), {
  checkedAt: at,
  repos: [
    checked("dodd-core", "0.64.0", { unreleased: { branch: "stage", base: "0.64.0", tip: "a".repeat(40), count: 1, changes: [{ sha: "a".repeat(7), pr: 12, title: "Rows with a state" }], prepared: null, url: null } }),
    ...Object.entries({ backups: "1.5.0", "disk-space": "0.4.0", notes: "1.0.0", worktrees: "2.1.0" }).map(([name, latest]) => checked(name, latest, repos[name])),
  ],
});
/** What the updater wrote last; null: it never ran. */
export function writeUpdate(ws, status) {
  const file = state(ws, "updates", "status.json");
  if (status) put(file, { attempt: "fixture-1", startedAt: ago(4), at: ago(3), log: "updates/fixture-1.log", what: ["core 0.63.0 -> 0.64.0", "backups 1.4.0 -> 1.4.2"], ...status });
  else fs.rmSync(file, { force: true });
}
export { ago };

export function writeVersions(ws) {
  const roots = [
    pack(ws, "backups", "1.4.2", { newer: "1.5.0" }),
    pack(ws, "disk-space", "0.3.0", { newer: "0.4.0" }),
    pack(ws, "maps", "3.0.0", { host: ">=9.0.0" }),
    pack(ws, "notes", "1.0.0"),
    pack(ws, "worktrees", "2.1.0"),
  ];
  put(path.join(ws, "dodd.config.yaml"), `workspace: { timezone: Europe/Berlin }\nmoduleRoots:\n${roots.join("")}`);
  put(state(ws, "machine.yaml"), "version: 1\npackOverrides:\n  notes: { enabled: false }\n");
  writeCheck(ws);
}
