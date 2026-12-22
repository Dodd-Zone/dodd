// Self-test: the dates lessons write are the local day of this machine, at night
// too. Temp workspaces only; each check sets its own time zone.
//
//   node packages/lessons/src/local-day.selftest.mjs

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { NIGHTS, clockImport, inZone } from "../../core-lib/src/night-clock.mjs";
import { selftestEnv } from "../../core-lib/src/test-env.mjs";
import { createBaseline } from "./activation.mjs";
import { FACTS_VERSION, factsDir } from "./facts.mjs";
import { readQueue, runIntake } from "./queue.mjs";
import { loadLessons } from "./store.mjs";

let pass = 0;
let total = 0;
function check(name, cond, detail = "") {
  total++;
  if (cond) pass++;
  console.log(`${cond ? "OK  " : "FAIL"} ${name}${detail && !cond ? `  (${detail})` : ""}`);
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-local-day-"));
const cli = fileURLToPath(new URL("../../../ops/scripts/lessons.mjs", import.meta.url));
const put = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
const lessonFile = (ws) => path.join(ws, "content", "vault", "lessons", "night-lesson", "README.md");
const LESSON = `---
type: lesson
id: night-lesson
title: Night lesson
summary: A lesson with plain YAML dates.
category: action
status: active
severity: medium
portable: true
created: 2026-06-10
last_verified: 2026-06-10
triggers:
  prompt:
    - night
---

Body.
`;

for (const [i, night] of NIGHTS.entries()) {
  const at = Date.parse(night.at);
  const where = `${night.zone} at ${night.hour === 0 ? "00:30" : "23:30"}`;
  const ws = path.join(root, `ws${i}`);
  put(lessonFile(ws), LESSON);
  // Only approved lessons are loaded and exported.
  createBaseline(ws, () => LESSON);

  inZone(night.zone, () => {
    check(`${where}: the test process is in that zone`, new Date(at).getHours() === night.hour, String(new Date(at).getHours()));

    // A memory candidate is dated by the memory file's time.
    const memDir = path.join(ws, "mem");
    fs.mkdirSync(memDir, { recursive: true });
    runIntake(ws, { memDir, now: at - 86_400_000 });
    const memory = path.join(memDir, "feedback_night.md");
    put(memory, "---\nname: feedback_night\ndescription: a lesson written at night\ntype: feedback\n---\n\nBody.\n");
    fs.utimesSync(memory, new Date(at), new Date(at));
    // The same failure in three sessions is a candidate from the session facts.
    for (const n of [1, 2, 3]) {
      const row = { v: FACTS_VERSION, session: `night-${n}`, at: night.at, errors: [{ tool: "Bash", sig: "the night command failed", n: 1 }] };
      put(path.join(factsDir(ws, `night-${n}`), "facts.jsonl"), `${JSON.stringify(row)}\n`);
    }
    runIntake(ws, { memDir, now: at });
    const items = readQueue(ws).items;
    for (const kind of ["memory", "facts"]) {
      const item = items.find((x) => x.source.kind === kind);
      check(`${where}: a ${kind} candidate has the local day`, item?.source.date === night.day, `${item?.source.date}`);
      check(`${where}: the ${kind} candidate id holds no date`, !!item && !/\d{4}-\d{2}-\d{2}/.test(item.cid), item?.cid);
    }

    const lesson = loadLessons(ws, { useCache: false }).lessons.find((l) => l.id === "night-lesson");
    check(`${where}: a YAML date in a lesson shows the same day`, lesson?.created === "2026-06-10" && lesson?.last_verified === "2026-06-10", JSON.stringify([lesson?.created, lesson?.last_verified]));
  });

  const out = path.join(root, `out${i}`);
  const run = spawnSync(process.execPath, ["--import", clockImport(night.at), cli, "export", "--portable", "--out", out, "--ws", ws], {
    encoding: "utf8",
    env: selftestEnv(process.env, { TZ: night.zone, DODD_NO_BROWSER: "1" }),
  });
  const exportedFile = path.join(out, "night-lesson", "README.md");
  const exported = fs.existsSync(exportedFile) ? fs.readFileSync(exportedFile, "utf8") : "";
  check(`${where}: an exported lesson has the local day`, exported.includes(`exported ${night.day} from another Dodd workspace`), run.stderr || exported);
  check(`${where}: an exported lesson keeps its own dates`, /^created: 2026-06-10$/m.test(exported) && /^last_verified: 2026-06-10$/m.test(exported), exported);
}

fs.rmSync(root, { recursive: true, force: true });
console.log(`\n${pass}/${total} local-day checks passed`);
process.exit(pass === total ? 0 : 1);
