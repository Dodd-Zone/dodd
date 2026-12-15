// Delivery self-test (M1-M3 of the G+H contract, plus collection and the harness roots).
import fs from "node:fs";
import path from "node:path";
import {
  approveCurrentGroups, approveGroup, approvedSkills, collectGarbage, currentSetPreview, ensureMaterialized, pendingGroups, readActivation, verifyOutputs,
} from "./index.mjs";
import { check, done, eq, linkDir, ok, richSkill, skill, workspace } from "./testkit.mjs";

const KEY = "skill:claude/alpha";
const baseline = (ws) => approveCurrentGroups(ws, { expected: Object.fromEntries(currentSetPreview(ws).approve.map((a) => [a.group, a.digest])) });
const outOf = (ws, root = "claude", name = "alpha") => path.join(ws, ".dodd", "activation", "out", "skills", root, name);
const objects = (ws) => path.join(ws, ".dodd", "activation", "objects");

check("M1 a lost delivery folder is rebuilt from objects; a second run changes nothing", () => {
  const ws = workspace();
  skill(ws, "claude", "alpha", richSkill(1));
  baseline(ws);
  const files = fs.readdirSync(outOf(ws), { recursive: true }).sort();
  eq(files.includes(".dodd-activation.json") && files.includes(path.join("scripts", "run.mjs")), true);
  fs.rmSync(path.join(ws, ".dodd", "activation", "out"), { recursive: true });
  eq(ensureMaterialized(ws).changed, [KEY]);
  eq(fs.readdirSync(outOf(ws), { recursive: true }).sort(), files);
  eq(ensureMaterialized(ws), { changed: [], problems: [] });
  const marker = JSON.parse(fs.readFileSync(path.join(outOf(ws), ".dodd-activation.json"), "utf8"));
  eq([marker.group, marker.revision], [KEY, 1]);
});

check("M2 a lost object is restored from a working member with its hash; otherwise the group is damaged and withheld", () => {
  const ws = workspace();
  const dir = skill(ws, "claude", "alpha", richSkill(1));
  baseline(ws);
  const sha = readActivation(ws).state.groups[KEY].members.find((m) => m.path === "SKILL.md").sha256;
  fs.rmSync(path.join(objects(ws), sha));
  fs.rmSync(outOf(ws), { recursive: true });
  eq(ensureMaterialized(ws).changed, [KEY], "rebuilt with the repaired object");
  ok(fs.existsSync(path.join(objects(ws), sha)));
  // Wrong bytes in an object, and no working member to prove them: damaged.
  fs.writeFileSync(path.join(objects(ws), sha), "forged");
  fs.writeFileSync(path.join(dir, "SKILL.md"), "an edit\n");
  fs.rmSync(outOf(ws), { recursive: true });
  eq(ensureMaterialized(ws).problems, [{ group: KEY, code: "damaged" }]);
  const d = approvedSkills(ws, { harness: "claude-code" });
  eq([d.skills.length, d.held[0]?.reason], [0, "damaged"]);
  const r = pendingGroups(ws).groups.find((g) => g.group === KEY);
  eq([r.state, r.approved.effectiveDigest], ["damaged", null]);
  // Approving the working version replaces the damaged revision.
  approveGroup(ws, { group: KEY, expectedCurrentDigest: r.current.digest, expectedApprovedDigest: null });
  eq(fs.readFileSync(path.join(approvedSkills(ws, { harness: "claude-code" }).skills[0].dir, "SKILL.md"), "utf8"), "an edit\n");
});

check("M3 an edited delivered copy is rebuilt; one that cannot be replaced is reported", () => {
  const ws = workspace();
  const dir = skill(ws, "claude", "alpha", richSkill(1));
  baseline(ws);
  const approved = fs.readFileSync(path.join(outOf(ws), "SKILL.md"), "utf8");
  fs.writeFileSync(path.join(outOf(ws), "SKILL.md"), "tampered\n");
  fs.writeFileSync(path.join(outOf(ws), "extra.md"), "added\n");
  eq(ensureMaterialized(ws).changed, [KEY]);
  eq(fs.readFileSync(path.join(outOf(ws), "SKILL.md"), "utf8"), approved);
  ok(!fs.existsSync(path.join(outOf(ws), "extra.md")));
  const held = () => { throw Object.assign(new Error("held open"), { code: "EBUSY" }); };
  fs.writeFileSync(path.join(outOf(ws), "SKILL.md"), "tampered\n");
  eq(ensureMaterialized(ws, { rename: held }).problems, [{ group: KEY, code: "tampered-output" }]);
  eq(approvedSkills(ws, { harness: "claude-code" }).skills.length, 1, "approvedSkills rebuilds it on its own call");
  // An earlier approved revision that cannot be replaced is only stale.
  fs.writeFileSync(path.join(dir, "SKILL.md"), "v2\n");
  const r = pendingGroups(ws).groups.find((g) => g.group === KEY);
  const before = fs.mkdtempSync(path.join(ws, "keep-"));
  fs.cpSync(outOf(ws), before, { recursive: true });
  approveGroup(ws, { group: KEY, expectedCurrentDigest: r.current.digest, expectedApprovedDigest: r.approved.effectiveDigest });
  fs.rmSync(outOf(ws), { recursive: true });
  fs.cpSync(before, outOf(ws), { recursive: true });
  eq(ensureMaterialized(ws, { rename: held }).problems, [{ group: KEY, code: "stale-output" }]);
  ok(!fs.readdirSync(path.join(ws, ".dodd", "activation", "staging")).length, "no staging left behind");
});

check("no state, or a damaged one: delivered copies are removed and nothing is listed", () => {
  const ws = workspace();
  skill(ws, "claude", "alpha", richSkill(1));
  baseline(ws);
  ok(fs.existsSync(outOf(ws)));
  fs.rmSync(path.join(ws, ".dodd", "activation", "state.json"));
  const d = approvedSkills(ws, { harness: "claude-code" });
  eq([d.status, d.skills.length], ["none", 0]);
  ok(!fs.existsSync(outOf(ws)), "copies removed");
});

check("harness roots: claude-code gets .claude/skills, codex gets .agents/skills; new folders are held", () => {
  const ws = workspace();
  skill(ws, "claude", "alpha", richSkill(1));
  skill(ws, "agents", "beta", richSkill(2));
  baseline(ws);
  skill(ws, "agents", "gamma", richSkill(3));
  eq(approvedSkills(ws, { harness: "claude-code" }).skills.map((s) => s.name), ["alpha"]);
  const c = approvedSkills(ws, { harness: "codex" });
  eq(c.skills.map((s) => [s.name, s.dir]), [["beta", outOf(ws, "agents", "beta")]]);
  eq(c.held, [{ name: "gamma", reason: "new" }]);
});

check("collection removes objects no kept revision names, and leftovers", () => {
  const ws = workspace();
  skill(ws, "claude", "alpha", richSkill(1));
  baseline(ws);
  const kept = fs.readdirSync(objects(ws)).sort();
  fs.writeFileSync(path.join(objects(ws), "f".repeat(64)), "orphan");
  fs.mkdirSync(path.join(ws, ".dodd", "activation", "staging", "x"), { recursive: true });
  fs.mkdirSync(path.join(outOf(ws, "claude", ".old-alpha-1234")), { recursive: true });
  eq(collectGarbage(ws).removed, 1);
  eq(fs.readdirSync(objects(ws)).sort(), kept);
  ok(!fs.existsSync(path.join(ws, ".dodd", "activation", "staging")));
  ok(!fs.existsSync(outOf(ws, "claude", ".old-alpha-1234")));
});

check("a link where a store folder belongs is never followed: nothing outside is removed or written", () => {
  const ws = workspace();
  skill(ws, "claude", "alpha", richSkill(1));
  baseline(ws);
  const outside = path.join(ws, "content", "outside");
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, "keep.txt"), "keep\n");
  const root = path.join(ws, ".dodd", "activation", "out", "skills", "claude");
  fs.rmSync(root, { recursive: true });
  linkDir(outside, root);
  eq(ensureMaterialized(ws), { changed: [], problems: [{ group: "*", code: "tampered-output" }] });
  eq(fs.readdirSync(outside), ["keep.txt"], "the folder behind the link is untouched");
  const d = approvedSkills(ws, { harness: "claude-code" });
  eq([d.skills.length, d.held[0]?.reason], [0, "tampered-output"]);
});

check("while another writer holds the lock a reader waits briefly and reports busy, not damaged", () => {
  const ws = workspace();
  skill(ws, "claude", "alpha", richSkill(1));
  baseline(ws);
  fs.rmSync(outOf(ws), { recursive: true });
  const lock = path.join(ws, ".dodd", "activation", "state.json.lock");
  fs.writeFileSync(lock, JSON.stringify({ pid: 1, token: "another-writer" }));
  const t0 = Date.now();
  const d = approvedSkills(ws, { harness: "claude-code" });
  ok(Date.now() - t0 < 5000, "a reader does not wait the writer's 10 s");
  eq([d.skills.length, d.held[0]?.reason, d.problems], [0, "busy", [{ group: "*", code: "busy" }]]);
  ok(fs.existsSync(lock), "another writer's lock is never removed");
  fs.rmSync(lock);
  eq(approvedSkills(ws, { harness: "claude-code" }).skills.map((s) => s.name), ["alpha"]);
});

check("verifyOutputs reports an edited or old copy without changing it (doctor)", () => {
  const ws = workspace();
  const dir = skill(ws, "claude", "alpha", richSkill(1));
  baseline(ws);
  eq(verifyOutputs(ws), { problems: [] });
  const copy = path.join(outOf(ws), "SKILL.md");
  fs.appendFileSync(copy, "TAMPERED\n");
  eq(verifyOutputs(ws), { problems: [{ group: KEY, code: "tampered-output" }] });
  ok(fs.readFileSync(copy, "utf8").endsWith("TAMPERED\n"), "read-only: the copy is not rebuilt");
  ensureMaterialized(ws);
  eq(verifyOutputs(ws), { problems: [] });
  // An approval that moved past the delivered copy: stale, not tampered.
  const keep = fs.mkdtempSync(path.join(ws, "keep-"));
  fs.cpSync(outOf(ws), keep, { recursive: true });
  fs.writeFileSync(path.join(dir, "SKILL.md"), "v2\n");
  const r = pendingGroups(ws).groups.find((g) => g.group === KEY);
  approveGroup(ws, { group: KEY, expectedCurrentDigest: r.current.digest, expectedApprovedDigest: r.approved.effectiveDigest });
  fs.rmSync(outOf(ws), { recursive: true });
  fs.cpSync(keep, outOf(ws), { recursive: true });
  eq(verifyOutputs(ws), { problems: [{ group: KEY, code: "stale-output" }] });
});

done("activation materialize");
