// Every state of every page, in parts for several runners. It takes minutes, so a run that doesn't ask for it by name leaves it out:
//   gh workflow run browser-specs.yml --ref <branch> -f specs=lab-all-1        and the same with 2, 3 and 4
//   here: SPECS=lab-all-1 node apps/control-plane/e2e/run.mjs --only lab-all-1
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";
import { test } from "node:test";
import { APP } from "./open.mjs";

/** The spec file of one part. What a state does wrong is a test of its own, so that its name is in the result. */
export function labAll(part, parts) {
  // By any name that chooses this file: a chosen one must not be green with nothing checked.
  const asked = process.env.SPECS?.split(",").some((name) => `41-lab-all-${part}.spec.mjs`.includes(name.trim()));
  test(`lab.all.${part}: every state of part ${part} of ${parts} is reached`, { skip: !asked && "only by its name, see e2e/lab/all.mjs" }, async (t) => {
    const args = [path.join("e2e", "lab.mjs"), "check", "all", "--skip-build", "--at-once", "4", "--part", `${part}/${parts}`];
    if (process.env.E2E_BROWSER) args.push("--browser", process.env.E2E_BROWSER);
    // Shorter than the step of the workflow, which would end without a word about the states.
    const lab = spawn(process.execPath, args, { cwd: APP, stdio: ["ignore", "pipe", "inherit"], windowsHide: true, timeout: 480_000 });
    let said = "";
    lab.stdout.setEncoding("utf8").on("data", (text) => { said += text; });
    const code = await new Promise((resolve, reject) => lab.on("error", reject).on("close", resolve));
    console.log(said);
    const bad = said.split("\n").filter((line) => line.startsWith("FAIL ") || line.includes(", with an error in the browser: ") || line.includes(", but "));
    for (const line of bad) await t.test(line.replace(/^\S+ +/, "").replace(/ \(\d+ ms\)/, ""), () => assert.fail("see its name"));
    assert.match(said, /^lab: \d+ of \d+ states reached$/m, `lab.mjs ended before its last state, exit code ${code}`);
    assert.ok(code === 0 || bad.length, `exit code ${code}`);
  });
}
