// Dodd's rules in a made-up workspace, as setup and each update write them: without them Health names them as missing and
// Versions shows a migration that waits.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CORE_RULES_FILE, coreRulesText, readCoreRules } from "@dodd/core-lib/core-rules";

const CORE = fileURLToPath(new URL("../../../../", import.meta.url));

export function writeRules(ws) {
  const file = path.join(ws, CORE_RULES_FILE);
  const { source, own } = readCoreRules(ws, CORE);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, coreRulesText(source, own));
}
