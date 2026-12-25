// Store self-test (S1-S4 of the G+H contract): read states, the strict shape, capture limits, skill scanning.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  approveCurrentGroups, approveGroup, approvedSkills, captureFolder, currentSetPreview, groupDigest, groupFromMembers, pendingGroups,
  readActivation, scanSkills, stateFile, workspaceKey,
} from "./index.mjs";
import { check, done, eq, linkDir, ok, richSkill, skill, stateBytes, throwsCode, workspace } from "./testkit.mjs";

const baseline = (ws) => {
  const p = currentSetPreview(ws);
  return approveCurrentGroups(ws, { expected: Object.fromEntries(p.approve.map((a) => [a.group, a.digest])) });
};

check("S1 no state: nothing supplied, nothing pending, approvals pause", () => {
  const ws = workspace();
  skill(ws, "claude", "alpha", richSkill(1));
  eq(readActivation(ws).status, "none");
  const d = approvedSkills(ws, { harness: "claude-code" });
  eq([d.status, d.skills.length], ["none", 0]);
  eq(pendingGroups(ws).status, "none");
  const g = captureFolder("skill", "skill:claude/alpha", path.join(ws, ".claude", "skills", "alpha"));
  throwsCode(() => approveGroup(ws, { group: "skill:claude/alpha", expectedCurrentDigest: g.digest, expectedApprovedDigest: null }), "paused");
  eq(stateBytes(ws), null, "nothing written");
});

check("S2 corrupt states: not JSON, other schema, other workspace, unknown key, oversized, a second link", () => {
  const ws = workspace();
  skill(ws, "claude", "alpha", richSkill(1));
  baseline(ws);
  const good = stateBytes(ws);
  const state = JSON.parse(good);
  const cases = {
    "not json": "{",
    schema: JSON.stringify({ ...state, schema: "dodd.activation/2" }),
    workspace: JSON.stringify({ ...state, workspace: "0".repeat(64) }),
    "unknown key": JSON.stringify({ ...state, extra: 1 }),
    "group key": JSON.stringify({ ...state, groups: { ...state.groups, "skill:claude/alpha": { ...state.groups["skill:claude/alpha"], note: "x" } } }),
    oversized: JSON.stringify({ ...state, pad: "x".repeat(4 * 1024 * 1024) }),
  };
  for (const [name, text] of Object.entries(cases)) {
    fs.writeFileSync(stateFile(ws), text, { mode: 0o600 });
    const r = readActivation(ws);
    eq(r.status, "corrupt", name);
    eq(approvedSkills(ws, { harness: "claude-code" }).skills.length, 0, `${name}: nothing delivered`);
    throwsCode(() => approveGroup(ws, { group: "skill:claude/alpha", expectedCurrentDigest: null, expectedApprovedDigest: null }), "paused");
  }
  fs.writeFileSync(stateFile(ws), good, { mode: 0o600 });
  eq(readActivation(ws).status, "ok");
  fs.linkSync(stateFile(ws), path.join(ws, "second-name.json"));
  eq(readActivation(ws).status, "corrupt", "a hard link is refused");
  fs.rmSync(path.join(ws, "second-name.json"));
  eq(readActivation(ws).status, "ok");
  // Recovery from damage keeps the damaged file.
  fs.writeFileSync(stateFile(ws), "{", { mode: 0o600 });
  const p = currentSetPreview(ws);
  throwsCode(() => approveCurrentGroups(ws, { expected: Object.fromEntries(p.approve.map((a) => [a.group, a.digest])) }), "exists");
  approveCurrentGroups(ws, { expected: Object.fromEntries(p.approve.map((a) => [a.group, a.digest])), replaceDamaged: true });
  eq(readActivation(ws).status, "ok");
  ok(fs.readdirSync(path.dirname(stateFile(ws))).some((n) => n.startsWith("state.json.damaged-")), "damaged file kept");
});

check("S2b another file in the state's place while it is opened is refused, also on a drive whose file numbers need all 64 bits", () => {
  const ws = workspace();
  skill(ws, "claude", "alpha", richSkill(1));
  baseline(ws);
  const other = path.join(ws, "other.json");
  fs.writeFileSync(other, stateBytes(ws), { mode: 0o600 });
  const real = { lstatSync: fs.lstatSync, fstatSync: fs.fstatSync, openSync: fs.openSync }, numbers = new Map();
  for (const name of ["lstatSync", "fstatSync"]) {
    fs[name] = (target, o) => {
      const s = real[name](target, o), ino = s && real[name](target, { bigint: true }).ino;
      if (!s) return s;
      if (!numbers.has(ino)) numbers.set(ino, 2n ** 62n + BigInt(numbers.size)); // as plain numbers they are all the same
      return Object.assign(s, { ino: o?.bigint ? numbers.get(ino) : Number(numbers.get(ino)) });
    };
  }
  fs.openSync = (file, ...rest) => {
    if (file === stateFile(ws) && fs.existsSync(other)) fs.renameSync(other, file);
    return real.openSync(file, ...rest);
  };
  try {
    eq(readActivation(ws).status, "corrupt", "the other file");
    eq(readActivation(ws).status, "ok", "nothing changes while it is opened");
  } finally {
    Object.assign(fs, real);
  }
  ok(numbers.size > 1 && !fs.existsSync(other), "the file was swapped");
});

check("S2b the workspace key matches the grant store's formula", () => {
  const ws = workspace();
  const real = (p) => fs.realpathSync.native(p);
  eq(workspaceKey(ws), crypto.createHash("sha256").update(JSON.stringify([real(path.join(ws, "content")), real(path.join(ws, ".dodd"))])).digest("hex"));
});

check("S3 invalid groups: each limit has its code, cannot be approved, the approved revision stays", () => {
  const ws = workspace();
  const dir = skill(ws, "claude", "alpha", richSkill(1));
  baseline(ws);
  const key = "skill:claude/alpha";
  const approved = readActivation(ws).state.groups[key].digest;
  const reset = () => {
    fs.rmSync(dir, { recursive: true, force: true });
    skill(ws, "claude", "alpha", richSkill(1));
  };
  const cases = [
    ["binary-member", () => fs.writeFileSync(path.join(dir, "logo.bin"), Buffer.from([0xff, 0xfe, 0x00, 0x81]))],
    ["member-too-large", () => fs.writeFileSync(path.join(dir, "big.md"), "x".repeat(64 * 1024 + 1))],
    ["too-many", () => { for (let i = 0; i < 50; i++) fs.writeFileSync(path.join(dir, `f${i}.md`), "x"); }],
    ["too-large", () => { for (let i = 0; i < 9; i++) fs.writeFileSync(path.join(dir, `f${i}.md`), "x".repeat(60 * 1024)); }],
    ["linked-member", () => linkDir(path.join(ws, "content"), path.join(dir, "outside"))],
  ];
  for (const [code, make] of cases) {
    reset();
    make();
    const g = captureFolder("skill", key, dir);
    eq([g.problem, g.digest], [code, null], code);
    const row = pendingGroups(ws).groups.find((r) => r.group === key);
    eq([row.state, row.current.problem], ["invalid", code], `${code} pending`);
    throwsCode(() => approveGroup(ws, { group: key, expectedCurrentDigest: null, expectedApprovedDigest: approved }), "invalid");
    const d = approvedSkills(ws, { harness: "claude-code" });
    eq(d.skills.map((s) => [s.name, s.digest]), [["alpha", approved]], `${code}: approved revision still delivered`);
  }
  // Paths a case-insensitive or Windows file system cannot hold are checked on the member list.
  const one = (p) => groupFromMembers("skill", key, [{ path: p, buf: Buffer.from("x") }]).problem;
  eq(groupFromMembers("skill", key, [{ path: "A.md", buf: Buffer.from("x") }, { path: "a.md", buf: Buffer.from("y") }]).problem, "case-collision");
  for (const p of ["con.txt", "x/../y", "a:b", "dir/name.", "trail ", "a\\b", "", "x//y", "./x"]) eq(one(p), "bad-path", JSON.stringify(p));
  eq(one("ok/name.md"), null);
});

check("S3b skip list, raw bytes and member order", () => {
  const ws = workspace();
  const dir = skill(ws, "agents", "beta", { "SKILL.md": "a\n", "node_modules/x.js": "x", ".git/HEAD": "x", "__pycache__/c.pyc": "x", "Thumbs.db": "x", ".DS_Store": "x" });
  const g = captureFolder("skill", "skill:agents/beta", dir);
  eq(g.members.map((m) => m.path), ["SKILL.md"]);
  fs.writeFileSync(path.join(dir, "SKILL.md"), "a\r\n");
  ok(captureFolder("skill", "skill:agents/beta", dir).digest !== g.digest, "CRLF is a different revision");
  const m = [{ path: "b", sha256: "1".repeat(64), bytes: 1 }, { path: "a", sha256: "2".repeat(64), bytes: 1 }];
  eq(groupDigest({ kind: "skill", key: "skill:agents/beta", members: m }), groupDigest({ kind: "skill", key: "skill:agents/beta", members: [...m].reverse() }));
});

check("S4 a skill folder that is a link: alias or outside-root, never delivered", () => {
  const ws = workspace();
  const real = skill(ws, "claude", "alpha", richSkill(1));
  const outside = path.join(ws, "content", "elsewhere");
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, "SKILL.md"), "x");
  fs.mkdirSync(path.join(ws, ".agents", "skills"), { recursive: true });
  linkDir(real, path.join(ws, ".agents", "skills", "alpha-copy"));
  linkDir(outside, path.join(ws, ".claude", "skills", "outer"));
  const s = scanSkills(ws);
  eq(s.groups.map((g) => g.key), ["skill:claude/alpha"]);
  eq(s.held.map((h) => [h.key, h.reason]).sort(), [["skill:agents/alpha-copy", "alias"], ["skill:claude/outer", "outside-root"]]);
  baseline(ws);
  eq(approvedSkills(ws, { harness: "claude-code" }).skills.map((x) => x.name), ["alpha"]);
  eq(approvedSkills(ws, { harness: "codex" }).skills.length, 0);
  ok(approvedSkills(ws, { harness: "codex" }).held.some((h) => h.name === "alpha-copy" && h.reason === "alias"));
  // A name that only differs in case is not a managed skill name.
  fs.mkdirSync(path.join(ws, ".claude", "skills", "Upper"));
  ok(!scanSkills(ws).groups.some((g) => g.key.includes("Upper")));
});

done("activation store");
