// Minimal .env loader — no dependency on dotenv. Reads KEY=VALUE pairs from the
// given env file, ignoring comments and blank lines. Existing process.env values
// win (so a real env var can override the file). Lifted from an earlier tool;
// the only change is that the env-file path is now a parameter (was hardcoded to
// REPO_ROOT/.env) so any service can point it at its own .env.

import { readFileSync, existsSync } from "node:fs";

export function loadEnv(envPath: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!existsSync(envPath)) return out;
  const text = readFileSync(envPath, "utf8");
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    // strip surrounding quotes if present
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

export function requireEnv(env: Record<string, string>, key: string, hint?: string): string {
  const v = process.env[key] ?? env[key];
  if (!v) {
    console.error(`Missing required env var: ${key}`);
    if (hint) console.error(`  ${hint}`);
    process.exit(2);
  }
  return v;
}
