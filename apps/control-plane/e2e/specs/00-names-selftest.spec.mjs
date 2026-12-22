// The names of `run.mjs --only`. No dashboard and no browser involved.
import assert from "node:assert/strict";
import { test } from "node:test";
import { pick } from "../lib/names.mjs";

const FILES = ["08-settings.spec.mjs", "24-ui-rows.spec.mjs", "25-ui-lists.spec.mjs"];

test("--only: every file without it, else the files that match one of the names, each file once", () => {
  assert.deepEqual(pick(FILES), FILES);
  assert.deepEqual(pick(FILES, "ui-"), FILES.slice(1));
  assert.deepEqual(pick(FILES, "settings, ui-rows,24"), FILES.slice(0, 2));
});

test("--only: a name that matches no file, or an empty one, stops the run", () => {
  assert.throws(() => pick(FILES, "ui-rows,setings"), /no spec file matches "setings"$/);
  for (const only of ["", "ui-rows,", ","]) assert.throws(() => pick(FILES, only), /no spec file matches ""/);
});
