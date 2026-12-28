// A long spec file in pieces: run.mjs starts the file once for each piece (E2E_PIECE="2/4"), and each time only every fourth of its steps is there,
// from the second on. Every step is in exactly one piece. So a step must not need one before it, and the file must not write on
// the shared dashboard: its pieces run at the same time. How many pieces a file has: lib/shard.mjs.
//
// flow() (lib/spec.mjs) takes part by itself. A file with plain tests takes `describe` and `test` from here instead of node:test.
import { describe as nodeDescribe, test as nodeTest } from "node:test";

const text = process.env.E2E_PIECE;
const [, piece, pieces] = /^([1-9]\d*)\/([1-9]\d*)$/.exec(text ?? "1/1")?.map(Number) ?? [];
if (!(piece <= pieces)) throw new Error(`E2E_PIECE ${JSON.stringify(text)} is not <piece>/<pieces>, for example 2/4`);

let steps = 0;
let here = 0;
let inside = false;
/** Whether the next step of the file belongs to this piece. */
const mine = () => {
  const yes = steps++ % pieces === piece - 1;
  if (yes) here++;
  return yes;
};

export const test = (...args) => (inside || mine() ? nodeTest(...args) : undefined);
export function describe(...args) {
  if (inside) return nodeDescribe(...args);
  if (!mine()) return undefined;
  const body = args.pop();
  return nodeDescribe(...args, (...given) => {
    inside = true;
    try {
      // A step added after an await would be counted as one of the file, and then be in no piece.
      if (typeof body(...given)?.then === "function") throw new Error("describe() of lib/pieces.mjs takes no async function: a step could be left out");
    } finally { inside = false; }
  });
}

if (text) {
  process.on("exit", (code) => {
    console.log(`e2e: piece ${piece}/${pieces} has ${here} of ${steps} steps`);
    if (here || code) return;
    console.error("e2e: a piece without a step: the file has fewer steps than lib/shard.mjs gives it pieces");
    process.exitCode = 1;
  });
}
