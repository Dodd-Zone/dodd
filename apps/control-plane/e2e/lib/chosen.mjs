// Which spec files does this run take? run.mjs runs them, part.mjs only asks (no install and no browser needed for that).
//   only    parts of file names (--only), asked for by hand: nothing is left out then
//   part    "2/6": one of several parts
// In a pull request CI_SKIP names the specs that are not near the change (ops/scripts/lib/ci-tests.mjs).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { skipList } from "../../../../ops/scripts/lib/ci-skip.mjs";
import { pick } from "./names.mjs";
import { shard } from "./shard.mjs";

const SPECS = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "specs");

export function chosenSpecs({ only, part, skip = skipList(), files = fs.readdirSync(SPECS) } = {}) {
  const all = pick(files.filter((f) => f.endsWith(".spec.mjs")), only);
  const wanted = only ? all : all.filter((f) => !skip.has(`e2e/${f}`));
  const short = wanted.length < all.length;
  const specs = shard(wanted, part, undefined, { short });
  if (short) console.error(`e2e: ${wanted.length} of ${all.length} spec files are near the change, ${specs.length} in this part; the merge queue runs them all`);
  return specs;
}
