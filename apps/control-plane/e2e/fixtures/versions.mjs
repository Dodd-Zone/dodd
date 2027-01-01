// A workspace whose packs stand in every state of System > Versions and updates. Each pack is a git repository of its own with release
// tags, as an installed pack is. Made-up names only; nothing here has a remote.
import fs from "node:fs";
import path from "node:path";
import { writeRules } from "./core-rules.mjs";
import { ownGit } from "./own-git.mjs";

const CORE = JSON.parse(fs.readFileSync(new URL("../../../../package.json", import.meta.url), "utf8")).version;
const state = (ws, ...rel) => path.join(ws, ".dodd", ...rel);
const put = (file, body) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof body === "string" ? body : `${JSON.stringify(body, null, 2)}\n`);
};
const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
const git = (dir, ...args) => ownGit(dir, args);

/** A pack at `version`; `newer` is a release that its tags know already. */
function pack(ws, id, version, { newer, label, description, host = ">=0.41.0 <1.0.0", pages = [], jobs = [], module = "" } = {}) {
  const dir = path.join(ws, "packs", id);
  put(path.join(dir, "package.json"), { name: id, version, private: true });
  put(path.join(dir, "dodd.pack.yaml"), `schema: dodd.pack/1\nid: ${id}\n${label ? `label: ${label}\n` : ""}${description ? `description: ${description}\n` : ""}version: ${version}\npackApi: 1\nhost:\n  core: "${host}"\ncontributions:${[...pages.map((page) => `\n  - { id: ${page}, type: page, entry: modules/${id}/dodd.module.yaml }`), ...jobs.map((job) => `\n  - { id: ${job}, type: job, entry: modules/${id}/jobs/${job}/config.yaml }`)].join("") || " []"}\n`);
  put(path.join(dir, "modules", id, "dodd.module.yaml"), `name: ${id}\ndescription: What ${id} does, in one sentence.\n${pages.length ? `contributes:\n  pages:\n${pages.map((page) => `    - { id: ${page}, label: ${page[0].toUpperCase()}${page.slice(1)}, snapshot: true }\n`).join("")}` : ""}${module}`);
  for (const job of jobs) put(path.join(dir, "modules", id, "jobs", job, "run.mjs"), "");
  for (const job of jobs) put(path.join(dir, "modules", id, "jobs", job, "config.yaml"), `name: ${job}\ndescription: A made-up job.\nfrequency: daily\ntime: "09:00"\ntimezone: UTC\ndisplay: { name: "${job}", label: "FX", color: "#888888" }\nrunner: node\nexec: { command: node, args: ["run.mjs"], base: job }\nallowedTools: []\nmodel: none\ntimeoutMin: 5\nenabled: false\nmanagedBy: jobs\ningestsExternalContent: false\noutputs: [.dodd/cache/${id}/${job}.json]\n`);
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
    checked("dodd-core", CORE, { unreleased: { branch: "stage", base: CORE, tip: "a".repeat(40), count: 1, changes: [{ sha: "a".repeat(7), pr: 12, title: "Rows with a state" }], prepared: null, url: null } }),
    ...Object.entries({ backups: "1.5.0", "disk-space": "0.4.0", notes: "1.0.0", worktrees: "2.1.0" }).map(([name, latest]) => checked(name, latest, repos[name])),
  ],
});
/** What the updater wrote last; null: it never ran. */
export function writeUpdate(ws, status) {
  const file = state(ws, "updates", "status.json");
  if (status) put(file, { attempt: "fixture-1", startedAt: ago(4), at: ago(3), log: "updates/fixture-1.log", what: ["core 0.63.0 -> 0.64.0", "backups 1.4.0 -> 1.4.2"], ...status });
  else fs.rmSync(file, { force: true });
}
/** Attempts of the past, one receipt each, the newest first; null: none. */
export function writeHistory(ws, count) {
  const dir = state(ws, "updates", "history");
  fs.rmSync(dir, { recursive: true, force: true });
  for (let i = 1; i <= (count ?? 0); i++) put(path.join(dir, `past-${i}-1.json`), { schema: 1, source: "updater", attempt: `past-${i}`, state: i % 7 ? "updated" : "failed", startedAt: ago(i * 1440 + 5), at: ago(i * 1440), what: [`core 0.1.${count - i} -> 0.1.${count - i + 1}`], ...(i % 7 ? {} : { error: "The new release did not start" }) });
}
/** The packs that are off on this PC, as the switch writes them. */
export const writeOff = (ws, ...ids) => put(state(ws, "machine.yaml"), `version: 1\npackOverrides:\n${ids.map((id) => `  ${id}: { enabled: false }\n`).join("")}`);
export { ago };

export function writeVersions(ws) {
  const roots = [
    pack(ws, "backups", "1.4.2", { newer: "1.5.0" }),
    pack(ws, "disk-space", "0.3.0", { newer: "0.4.0", label: "Disk space" }),
    pack(ws, "maps", "3.0.0", { host: ">=9.0.0" }),
    pack(ws, "notes", "1.0.0"),
    pack(ws, "worktrees", "2.1.0", {
      description: "Keeps a checkout for each branch and adds `Stale` rows.", pages: ["trees"], jobs: ["tree-scan", "tree-cleanup"],
      module: "requires:\n  secrets: [FX_TREES_TOKEN]\nconfig:\n  keepDays: { default: 14 }\n",
    }),
  ];
  writeRules(ws);
  put(path.join(ws, "dodd.config.yaml"), `moduleRoots:\n${roots.join("")}jobs:\n  tree-scan: { enabled: true }\n`);
  writeOff(ws, "notes");
  put(path.join(ws, "content", "README.md"), "# Made-up workspace\n");
  writeCheck(ws);
}
