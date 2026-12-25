// A page's script as an approval group: what belongs to it, and what changes it.
import fs from "node:fs";
import path from "node:path";
import { approveCurrentGroups, approveGroup, currentSetPreview, pageKey, pendingGroups, readActivation, stateProblem, workspaceKey, START } from "./index.mjs";
import { check, done, eq, linkDir, ok, throwsCode, workspace } from "./testkit.mjs";

const KEY = pageKey("ATLAS", "weekly");
const put = (ws, rel, text) => {
  fs.mkdirSync(path.dirname(path.join(ws, rel)), { recursive: true });
  fs.writeFileSync(path.join(ws, rel), text);
};
const manifest = (renew, page = "reports/weekly.html") => `version: 1\nkey: ATLAS\nname: Atlas\nui:\n  nav:\n    - id: weekly\n      label: Weekly\n      path: ${page}\n${renew ? `      renew: ${renew}\n` : ""}`;
const RENEW = "{ run: ops/pages/build.mjs, args: [weekly], files: [ops/pages/lib.mjs] }";
function made(renew = RENEW) {
  const ws = workspace();
  put(ws, "content/projects/atlas/project.yaml", manifest(renew));
  put(ws, "ops/pages/build.mjs", "import './lib.mjs';\n");
  put(ws, "ops/pages/lib.mjs", "export {};\n");
  approveCurrentGroups(ws, { expected: Object.fromEntries(currentSetPreview(ws).approve.map((a) => [a.group, a.digest])) });
  return ws;
}
const row = (ws) => pendingGroups(ws, { withText: true }).groups.find((g) => g.group === KEY);
const approve = (ws) => {
  const r = row(ws);
  return approveGroup(ws, { group: KEY, expectedCurrentDigest: r.current?.digest ?? null, expectedApprovedDigest: r.approved?.effectiveDigest ?? null });
};

check("a page without the entry is no group", () => eq(row(made("")), undefined));
check("the first approval of a machine doesn't include a page's script", () => {
  const ws = workspace();
  put(ws, "content/projects/atlas/project.yaml", manifest(RENEW));
  eq(currentSetPreview(ws).approve, []);
});
check("the script, its files and how it is started wait together, and are shown", () => {
  const r = row(made());
  eq([r.state, r.members.map((m) => m.path)], ["new", [START, "ops/pages/build.mjs", "ops/pages/lib.mjs"].sort()]);
  eq(JSON.parse(r.members.find((m) => m.path === START).currentText), { script: "ops/pages/build.mjs", arguments: ["weekly"], files: ["ops/pages/lib.mjs"], writes: "content/projects/atlas/reports/weekly.html" });
});
for (const [what, change] of [
  ["the script", (ws) => put(ws, "ops/pages/build.mjs", "// other\n")],
  ["a file it uses", (ws) => put(ws, "ops/pages/lib.mjs", "// other\n")],
  ["an argument", (ws) => put(ws, "content/projects/atlas/project.yaml", manifest(RENEW.replace("weekly", "all")))],
  ["the page it writes", (ws) => put(ws, "content/projects/atlas/project.yaml", manifest(RENEW, "reports/other.html"))],
]) check(`another version of ${what} waits again`, () => {
  const ws = made();
  approve(ws);
  eq(row(ws), undefined);
  change(ws);
  eq(row(ws).state, "change");
});
check("an entry that goes is a removal, and approving it settles", () => {
  const ws = made();
  approve(ws);
  put(ws, "content/projects/atlas/project.yaml", manifest(""));
  eq(row(ws).state, "removal");
  approve(ws);
  eq(row(ws), undefined);
});
for (const [problem, change] of [
  ["missing-member", (ws) => fs.rmSync(path.join(ws, "ops/pages/lib.mjs"))],
  ["linked-member", (ws) => { fs.renameSync(path.join(ws, "ops/pages"), path.join(ws, "elsewhere")); linkDir(path.join(ws, "elsewhere"), path.join(ws, "ops/pages")); }],
  ["bad-path", (ws) => put(ws, "content/projects/atlas/project.yaml", manifest("{ run: ../build.mjs }"))],
  ["bad-entry", (ws) => put(ws, "content/projects/atlas/project.yaml", manifest("{ args: [weekly] }"))],
  ["bad-entry", (ws) => put(ws, "content/projects/atlas/project.yaml", `${manifest(RENEW)}ui: {\n`)],
]) check(`${problem} can't be approved`, () => {
  const ws = made();
  approve(ws);
  change(ws);
  eq([row(ws).state, row(ws).current.problem], ["invalid", problem]);
  eq(throwsCode(() => approve(ws), "invalid").detail, problem);
});
// Windows has no such right, and root may read all.
if (process.platform !== "win32" && process.getuid() !== 0) check("a script without the right to read it is one group that can't be read, and the other groups stay", () => {
  const ws = made();
  approve(ws);
  put(ws, ".claude/skills/other/SKILL.md", "# Other\n");
  for (const [rel, rights] of [["ops/pages/build.mjs", 0o644], ["ops/pages", 0o755]]) {
    fs.chmodSync(path.join(ws, rel), 0);
    try {
      eq([row(ws).state, row(ws).current.problem], ["invalid", "unreadable"]);
      eq(pendingGroups(ws).groups.map((g) => g.group), ["skill:claude/other", KEY]);
      eq(throwsCode(() => approve(ws), "invalid").detail, "unreadable");
    } finally { fs.chmodSync(path.join(ws, rel), rights); }
  }
  eq(row(ws), undefined);
});
check("the state keeps the shape that an older Dodd reads", () => {
  const ws = made();
  approve(ws);
  const { state } = readActivation(ws);
  eq(stateProblem(state, workspaceKey(ws)), null);
  ok(/^(skill|check|view):[A-Za-z0-9][A-Za-z0-9._/-]{0,159}$/.test(KEY));
  eq(state.groups[KEY].kind, "view");
});
done("pages");
