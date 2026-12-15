// Shipped with independently built Inbound packs.
import fs from "node:fs";
import path from "node:path";
import { parseArgs, parseEnv } from "node:util";
import { writeFileAtomic } from "../../../packages/core-lib/src/fs-atomic.ts";

function envAt(root) {
  const envFile = path.join(root, ".env");
  const values = fs.existsSync(envFile) ? parseEnv(fs.readFileSync(envFile, "utf8")) : {};
  return { ...values, ...process.env };
}

const writeJson = (file, value) => writeFileAtomic(file, JSON.stringify(value, null, 2) + "\n");

export async function runInboundFetcher(fetcher, readConfig) {
  const { values } = parseArgs({ options: { workspace: { type: "string" }, dry: { type: "boolean" } } });
  const home = values.workspace || process.env.DODD_WORKSPACE_ROOT || process.env.DODD_HOME || process.env.JARVIS_HOME;
  if (!home) throw new Error("Pass --workspace for a manual run.");
  const root = path.resolve(home);
  const current = path.join(root, ".dodd");
  const legacy = path.join(root, ".jarvis");
  const state = !fs.existsSync(current) && fs.existsSync(legacy) ? legacy : current;
  const env = envAt(root);
  const cache = path.join(state, "cache", fetcher.cache);
  const status = cache.replace(/\.json$/, ".status.json");
  const report = (value) => {
    if (!values.dry) writeJson(status, { ...value, at: new Date().toISOString() });
  };
  const missing = fetcher.credentials.filter(key => !env[key]?.trim());
  if (missing.length) {
    const reason = `set ${missing.join(", ")} in .env`;
    console.log(`${fetcher.id}: off (${reason})`);
    report({ state: "off", missing, reason });
    return;
  }
  try {
    const configName = fs.existsSync(path.join(root, "dodd.config.yaml")) ? "dodd.config.yaml" : "jarvis.config.yaml";
    const configFile = path.join(root, configName);
    const config = fs.existsSync(configFile)
      ? readConfig(fs.readFileSync(configFile, "utf8"))?.modules?.[fetcher.module ?? fetcher.id]?.config
      : {};
    const fromScheduler = env.DODD_MODULE_CONFIG ? JSON.parse(env.DODD_MODULE_CONFIG) : {};
    const rows = await fetcher.fetchRows({ env, config: { ...config, ...fromScheduler } });
    if (!values.dry) writeJson(cache, { fetchedAt: new Date().toISOString(), rows });
    report({ state: "ok", rows: rows.length });
    console.log(`${fetcher.id}: ok (${rows.length} rows)`);
  } catch (error) {
    const reason = (error instanceof Error ? error.message : String(error)).slice(0, 300);
    report({ state: "failed", reason });
    console.error(`${fetcher.id}: failed: ${reason}`);
    process.exitCode = 1;
  }
}
