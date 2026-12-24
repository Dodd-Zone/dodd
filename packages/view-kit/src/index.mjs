// The View Kit as the host serves it: the script and the stylesheet text, and the script's hash for the
// document's Content-Security-Policy. Read once; the files are plain and have no build step.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

let cached;

/** `{ js, css, jsHash }`. `jsHash` is a CSP hash source without its quotes: `sha256-<base64>`. */
export function kitAssets() {
  if (!cached) {
    const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
    const js = read("kit.js").replace("/* @height.js */", () => read("height.js").replace(/^export /m, ""));
    const css = read("kit.css");
    cached = Object.freeze({ js, css, jsHash: `sha256-${createHash("sha256").update(js, "utf8").digest("base64")}` });
  }
  return cached;
}
