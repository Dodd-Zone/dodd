// The leak scan's --text rules over a text, for the tools that write free text others
// may read (presence_set, notice_send). Runs the core's ops/scripts/lib/leak-rules.mjs.

import { execFileSync } from "@dodd/core-lib/child-process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export interface ScanResult {
  findings: number;
  lines: string[];
}

interface LeakRulesModule {
  loadRules: (root: string, env?: NodeJS.ProcessEnv, opts?: { git?: (args: string[], cwd: string) => string }) => {
    rules: unknown[];
    deny: unknown[];
  };
  textRulesFor: (env?: NodeJS.ProcessEnv) => unknown[];
  scanText: (text: string, rules: unknown[], opts?: { env?: NodeJS.ProcessEnv }) => { line: number; rule: string; shown: string }[];
}

/** The real scan: the core's leak rules, loaded once and with git answers cached. */
export function defaultScan(codeRoot: string): (text: string) => Promise<ScanResult> {
  let leakModPromise: Promise<LeakRulesModule> | null = null;
  const gitCache = new Map<string, { ok: true; value: string } | { ok: false; err: Error }>();
  const cachedGit = (args: string[], cwd: string): string => {
    const key = `${cwd}\0${args.join("\0")}`;
    const hit = gitCache.get(key);
    if (hit) {
      if (hit.ok) return hit.value;
      throw hit.err;
    }
    try {
      const value = execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], windowsHide: true }).trim();
      gitCache.set(key, { ok: true, value });
      return value;
    } catch (err) {
      gitCache.set(key, { ok: false, err: err as Error });
      throw err;
    }
  };
  const loadLeakMod = (): Promise<LeakRulesModule> => {
    if (!leakModPromise) {
      const localRules = join(codeRoot, "ops", "scripts", "lib", "leak-rules.mjs");
      const fallbackRules = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "ops", "scripts", "lib", "leak-rules.mjs");
      const target = existsSync(localRules) ? localRules : fallbackRules;
      leakModPromise = import(pathToFileURL(target).href) as Promise<LeakRulesModule>;
    }
    return leakModPromise;
  };
  return async (text) => {
    const mod = await loadLeakMod();
    const { rules } = mod.loadRules(codeRoot, process.env, { git: cachedGit });
    const hits = mod.scanText(text, [...rules, ...mod.textRulesFor(process.env)], { env: process.env });
    const lines = hits.map((h) => `line ${h.line}  ${h.rule}  ${h.shown}`);
    return { findings: lines.length, lines };
  };
}
