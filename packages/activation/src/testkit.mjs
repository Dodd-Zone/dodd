// Shared helpers for the activation self-tests: disposable workspaces only.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { stateFile } from "./store.mjs";

let failures = 0;
let passes = 0;
export function check(name, fn) {
  try {
    fn();
    passes++;
  } catch (e) {
    failures++;
    console.error(`FAIL ${name}: ${e?.stack ?? e}`);
  }
}
export function done(suite) {
  console.log(`${suite}: ${passes} passed, ${failures} failed`);
  if (failures) process.exit(1);
}
export function eq(a, b, msg = "") {
  const x = JSON.stringify(a);
  const y = JSON.stringify(b);
  if (x !== y) throw new Error(`${msg} expected ${y}, got ${x}`);
}
export function ok(v, msg = "expected true") {
  if (!v) throw new Error(msg);
}
export function throwsCode(fn, code) {
  try {
    fn();
  } catch (e) {
    if (e.code === code) return e;
    throw new Error(`expected ${code}, got ${e.code ?? e}`);
  }
  throw new Error(`expected ${code}, nothing thrown`);
}

const roots = [];
process.on("exit", () => {
  for (const r of roots) {
    try {
      fs.rmSync(r, { recursive: true, force: true });
    } catch {
      /* temp */
    }
  }
});
/** A fresh disposable workspace with content/ and .dodd/. */
export function workspace({ git = false } = {}) {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-activation-"));
  roots.push(ws);
  fs.mkdirSync(path.join(ws, "content"));
  fs.mkdirSync(path.join(ws, ".dodd"));
  if (git) {
    run(ws, ["init", "-q"]);
    run(ws, ["config", "user.email", "selftest@example.com"]);
    run(ws, ["config", "user.name", "test"]);
    run(ws, ["config", "core.autocrlf", "false"]);
  }
  return ws;
}
export function run(ws, args) {
  const r = spawnSync("git", ["-C", ws, ...args], { encoding: "utf8", windowsHide: true });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout;
}
export const commitAll = (ws) => {
  run(ws, ["add", "-A"]);
  run(ws, ["commit", "-q", "-m", "c", "--allow-empty"]);
};

/** Write a skill folder: files is { "SKILL.md": "text", "scripts/x.mjs": "..." }. */
export function skill(ws, root, name, files) {
  const dir = path.join(ws, root === "claude" ? ".claude" : ".agents", "skills", name);
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  return dir;
}
export const stateBytes = (ws) => {
  try {
    return fs.readFileSync(stateFile(ws), "utf8");
  } catch {
    return null;
  }
};
/** A directory link: a junction on Windows (no privilege needed), a symlink elsewhere. */
export const linkDir = (target, at) => fs.symlinkSync(target, at, process.platform === "win32" ? "junction" : "dir");
/** A realistic skill: a long SKILL.md with frontmatter and a helper script. */
export const richSkill = (n) => ({
  "SKILL.md": `---\nname: skill-${n}\ndescription: ${"Use when the owner asks for a long, careful thing. ".repeat(4)}\n---\n\n# Skill ${n}\n\n${"A step that explains what to do and why it matters.\n".repeat(40)}`,
  "scripts/run.mjs": `// helper ${n}\nexport const run = () => ${n};\n`,
  "reference/notes.md": `Notes ${n}\r\nwith CRLF line endings\r\n`,
});
