import { spawn } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import { constants } from "node:os";
import path from "node:path";

const app = process.cwd();
const require = createRequire(import.meta.url);
const ts = require("typescript");
const configFile = path.join(app, "tsconfig.json");
const { config, error } = ts.readConfigFile(configFile, ts.sys.readFile);
if (error) throw new Error(ts.flattenDiagnosticMessageText(error.messageText, "\n"));

const writeConfig = (dir, value) => fs.writeFileSync(path.join(dir, "tsconfig.json"), JSON.stringify(value));
const exitCode = (signal) => 128 + constants.signals[signal];
let scratch;
let active;
let interrupted;
const handlers = new Map(["SIGINT", "SIGTERM"].map((signal) => [signal, () => {
  // In a POSIX foreground group the child may have received the same signal.
  // Forward it anyway so a signal sent only to this wrapper also reaches it.
  const forward = interrupted ? "SIGKILL" : signal;
  interrupted ??= signal;
  active?.kill(forward);
}]));
for (const [signal, handler] of handlers) process.on(signal, handler);

const run = (script, args, cwd) => new Promise((resolve, reject) => {
  const child = spawn(process.execPath, [script, ...args], { cwd, stdio: "inherit", windowsHide: true });
  active = child;
  let error;
  child.once("error", (failure) => { error = failure; });
  child.once("close", (code, signal) => {
    active = undefined;
    if (error) reject(error);
    else resolve(code ?? (signal ? exitCode(signal) : 1));
  });
});

try {
  scratch = fs.mkdtempSync(path.join(app, ".typecheck-"));
  const generator = path.join(scratch, "generator");
  fs.mkdirSync(generator);
  // Next writes next-env.d.ts and may rewrite its selected tsconfig. Both
  // belong to this invocation, together with its generated route inputs.
  fs.symlinkSync(path.join(app, "app"), path.join(generator, "app"), "junction");
  fs.writeFileSync(path.join(generator, "next.config.mjs"), `
import config from "../../next.config.mjs";
export default { ...config, distDir: ".next", typescript: { ...config.typescript, tsconfigPath: "tsconfig.json" } };
`);
  writeConfig(generator, {
    extends: "../../tsconfig.json",
    compilerOptions: {},
    include: ["app", "next-env.d.ts", ".next/types/**/*.ts"],
  });
  process.exitCode = await run(require.resolve("next/dist/bin/next"), ["typegen"], generator);
  if (process.exitCode === 0 && !interrupted) {
    // The validator imports ../../app. Keeping types two levels below the
    // actual dashboard makes those imports resolve to the real route modules.
    fs.renameSync(path.join(generator, ".next", "types"), path.join(scratch, "types"));
    const nextEnv = fs.readFileSync(path.join(generator, "next-env.d.ts"), "utf8");
    fs.writeFileSync(path.join(scratch, "next-env.d.ts"), nextEnv.replace("./.next/types/", "./types/"));

    // Next appends one include glob per build directory to the editor config.
    // Use its source includes, paired with the declarations generated above.
    const sources = config.include.filter((entry) => entry !== "next-env.d.ts" && !entry.endsWith("/types/**/*.ts"));
    writeConfig(scratch, {
      extends: "../tsconfig.json",
      compilerOptions: { incremental: false },
      include: [...sources.map((entry) => `../${entry}`), "next-env.d.ts", "types/**/*.ts"],
    });
    // TypeScript 7 does the check. `typescript` stays version 5: Next and this
    // script use it as a library, which the main entry of 7 does not offer.
    // 7 does not export its bin, so it is found beside its package.json.
    const tsc = path.join(path.dirname(require.resolve("typescript-7/package.json")), "bin", "tsc");
    process.exitCode = await run(tsc, ["--noEmit", "--project", path.join(scratch, "tsconfig.json")], app);
  }
} finally {
  try {
    // Only this invocation's directory. Recursive rm unlinks the app junction.
    if (scratch) fs.rmSync(scratch, { recursive: true, force: true });
  } finally {
    for (const [signal, handler] of handlers) process.removeListener(signal, handler);
    if (interrupted) process.exitCode = exitCode(interrupted);
  }
}
