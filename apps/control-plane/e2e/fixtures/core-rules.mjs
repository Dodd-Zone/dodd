// Dodd's rules in a made-up workspace, as setup and each update write them: without them Health names them as missing and
// Versions shows a migration that waits.
import fs from "node:fs";
import path from "node:path";
import { CORE_RULES_FILE, coreRulesText } from "@dodd/core-lib/core-rules";

const at = (rel) => fs.readFileSync(new URL(`../../../../${rel}`, import.meta.url), "utf8");

export function writeRules(ws) {
  const file = path.join(ws, CORE_RULES_FILE);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, coreRulesText(at("CLAUDE.core.md"), JSON.parse(at("package.json")).version));
}
