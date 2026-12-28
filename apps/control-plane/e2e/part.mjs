#!/usr/bin/env node
// Has a part of the browser suite anything to do? Prints `work=true` or `work=false`, as a step output of ci.yml, so that a
// part without specs ends before it installs anything. run.mjs decides the same again (lib/chosen.mjs).
//
//   node apps/control-plane/e2e/part.mjs 2/6
import { chosenSpecs } from "./lib/chosen.mjs";

try {
  console.log(`work=${chosenSpecs({ part: process.argv[2] }).length > 0}`);
} catch (e) {
  console.error(`e2e: ${e.message}`);
  process.exit(2);
}
