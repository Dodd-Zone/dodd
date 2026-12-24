// Draws the home-screen icons from app/icon.svg. Run it after a change to that file, and commit what
// it writes: node scripts/make-phone-icons.mjs (scripts/phone-install.selftest.ts checks the result).
//   public/icons/icon-192.png, icon-512.png  the SVG as it is, rounded corners transparent
//   public/icons/icon-maskable-512.png       a full square; the mark smaller, inside the middle 80% circle
//   app/apple-icon.png                       a full square at 180; iOS rounds the corners itself
// The renderer is sharp, which Next already installs for its image optimiser.
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const sharp = createRequire(require.resolve("next/package.json"))("sharp");

/** How much of its size the mark keeps in the maskable icon. */
const MASKABLE_SCALE = 0.9;

const source = fs.readFileSync(path.join(APP, "app/icon.svg"), "utf8");
const parts = /^<svg[^>]*>\s*(<rect [^>]*\/>)([\s\S]*)<\/svg>\s*$/.exec(source);
if (!parts) throw new Error("app/icon.svg is no longer a background <rect> followed by the mark; change this script with it");
const [, background, mark] = parts;
const fill = /fill="(#[0-9a-fA-F]{6})"/.exec(background)?.[1];
if (!fill) throw new Error("the background <rect> of app/icon.svg has no #rrggbb fill");

/** The drawing at `size` pixels; `square` drops the rounded corners, `scale` shrinks the mark around the middle. */
function svg(size, { square = false, scale = 1 } = {}) {
  const plate = square ? background.replace(/\srx="[^"]*"/, "") : background;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96" width="${size}" height="${size}" fill="none">`
    + `${plate}<g transform="translate(48 48) scale(${scale}) translate(-48 -48)">${mark}</g></svg>`;
}

async function write(file, size, options = {}) {
  const image = sharp(Buffer.from(svg(size, options)));
  // A full square has no use for an alpha channel.
  if (options.square) image.flatten({ background: fill });
  const target = path.join(APP, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  await image.png({ compressionLevel: 9 }).toFile(target);
  console.log(`wrote ${file} (${size}x${size})`);
}

await write("public/icons/icon-192.png", 192);
await write("public/icons/icon-512.png", 512);
await write("public/icons/icon-maskable-512.png", 512, { square: true, scale: MASKABLE_SCALE });
await write("app/apple-icon.png", 180, { square: true });
