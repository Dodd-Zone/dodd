#!/usr/bin/env node
import { createRequire } from "node:module";
import { isMainModule } from "../../packages/core-lib/src/is-main.mjs";

/** Importable entry point. Loading it alone does not inspect a workspace. */
export async function previewConversion(workspace) {
  const require = createRequire(new URL("../../packages/project-context/package.json", import.meta.url));
  const { tsImport } = require("tsx/esm/api");
  const entry = new URL("../../packages/project-context/src/conversion-preview.ts", import.meta.url);
  const implementation = await tsImport(entry.href, import.meta.url);
  return implementation.previewConversion(workspace);
}

const usage = "Usage: node ops/scripts/conversion-preview.mjs --ws <workspace> [--json] [--detail]\n";

export async function run(argv) {
  if (argv.length === 1 && argv[0] === "--help") return { code: 0, out: usage };
  const flags = new Set();
  let workspace;
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (!["--ws", "--json", "--detail"].includes(flag) || flags.has(flag)) return { code: 2, out: usage };
    flags.add(flag);
    if (flag === "--ws") {
      workspace = argv[++i];
      if (!workspace || workspace.startsWith("--")) return { code: 2, out: usage };
    }
  }
  if (!workspace) return { code: 2, out: usage };
  let report;
  try {
    report = await previewConversion(workspace);
  } catch (error) {
    const missingLoader = error?.code === "MODULE_NOT_FOUND" || error?.code === "ERR_MODULE_NOT_FOUND";
    return { code: 1, out: missingLoader
      ? "Conversion preview could not load its dependencies. Install the core dependencies first.\n"
      : "Conversion preview could not read the workspace. Check that it is a regular, readable directory.\n" };
  }
  const json = JSON.stringify(report, null, 2) + "\n";
  if (flags.has("--json")) return { code: 0, out: json };
  const { projects, ownerQuestions, unknownPaths } = report;
  const summary = [
    "Workspace conversion preview (read-only)",
    "Project proposals: " + projects.filter(project => project.manifest).length + "/" + projects.length,
    "Owner questions: " + ownerQuestions.length + " | Unknown paths: " + unknownPaths.length,
    ...new Set(ownerQuestions.map(question => "- " + question.message)),
  ].join("\n") + "\n";
  return { code: 0, out: flags.has("--detail") ? summary + "\n" + json : summary };
}

if (isMainModule(import.meta.url)) {
  const result = await run(process.argv.slice(2));
  const stream = result.code ? process.stderr : process.stdout;
  stream.write(result.out);
  process.exitCode = result.code;
}
