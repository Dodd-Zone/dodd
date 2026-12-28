// node packages/core-lib/src/write-whole.selftest.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { writeWhole } from "./write-whole.mjs";

test("a write that takes only a part goes on until everything is written", () => {
  const text = "Ինչպե՞ս 日本 🙂 ".repeat(500), bytes = Buffer.from(text), parts = [];
  writeWhole(3, text, "utf8", (fd, data, at, length) => {
    assert.equal(fd, 3);
    const n = Math.min(length, 1000);
    parts.push(Buffer.from(data.subarray(at, at + n)));
    return n;
  });
  assert.ok(parts.length > 5);
  assert.ok(Buffer.concat(parts).equals(bytes));
  writeWhole(3, "", "utf8", () => assert.fail("nothing to write"));
});

test("a write that gets no further is an error, and so is one that fails", () => {
  let left = 1500;
  assert.throws(() => writeWhole(3, new Uint8Array(4000), undefined, (_fd, _data, _at, length) => { const n = Math.min(length, 1000, left); left -= n; return n; }), { code: "ENOSPC", syscall: "write" });
  assert.throws(() => writeWhole(3, "x", "utf8", () => { throw Object.assign(new Error("no"), { code: "EIO" }); }), { code: "EIO" });
});

// Without a length the loop would be skipped and a good file replaced by an empty one.
test("what is neither text nor bytes is refused, and the old file stays", async () => {
  const { writeFileAtomic } = await import("./fs-atomic.mjs");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-write-whole-"));
  try {
    const file = path.join(dir, "store.json");
    fs.writeFileSync(file, "old");
    for (const data of [7, { a: 1 }, new DataView(new ArrayBuffer(4)), new Uint16Array([1, 2, 3])]) {
      assert.throws(() => writeFileAtomic(file, data), TypeError, Object.prototype.toString.call(data));
      assert.equal(fs.readFileSync(file, "utf8"), "old");
      assert.deepEqual(fs.readdirSync(dir), ["store.json"]);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// The size limit of a process behaves like a disk that fills up: the first call writes what fits.
test("a disk that fills up keeps the old file and leaves nothing beside it", { skip: process.platform === "win32" && "needs a size limit of the shell (ulimit)" }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-write-whole-"));
  try {
    const file = path.join(dir, "store.json"), old = "o".repeat(100);
    fs.writeFileSync(file, old);
    const atomic = JSON.stringify(new URL("./fs-atomic.mjs", import.meta.url).href);
    for (const data of ['"n".repeat(300_000)', "new Uint8Array(300_000)"]) {
      const script = `const { writeFileAtomic } = await import(${atomic});
        try { writeFileAtomic(process.argv[1], ${data}); console.log("saved"); } catch (e) { console.log(e.code); }`;
      const run = spawnSync("bash", ["-c", 'ulimit -f 64; exec "$NODE" "$@"', "bash", "--input-type=module", "-e", script, file], { encoding: "utf8", env: { ...process.env, NODE: process.execPath }, cwd: path.dirname(fileURLToPath(import.meta.url)) });
      assert.match(run.stdout.trim(), /^(EFBIG|ENOSPC)$/, run.stderr);
      assert.equal(fs.readFileSync(file, "utf8"), old);
      assert.deepEqual(fs.readdirSync(dir), ["store.json"]);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
