// Self-test: what "Add to the home screen" reads (lib/phone-manifest.ts, app/manifest.webmanifest/route.ts,
// app/apple-icon.png, app/layout.tsx).
//   - the manifest names the product, the start address and a window without the browser's bar;
//   - every icon it names exists and has the size it says, and there is a 192, a 512 and a maskable 512;
//   - the maskable and the apple icon fill their square, and the maskable mark stays inside the middle
//     circle of 80%;
//   - the pictures hold the shapes of app/icon.svg where that file puts them;
//   - the colours are the dark tokens, and the layout takes its theme colour and title from the manifest;
//   - the manifest is served as one, and the layout links it so that the browser sends its cookies.
// Run: node --import tsx scripts/phone-install.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";
import { GET } from "../app/manifest.webmanifest/route";
import { phoneManifest } from "../lib/phone-manifest";

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel: string) => fs.readFileSync(path.join(APP, rel), "utf8");

let passed = 0;
const failed: string[] = [];
const check = (name: string, fn: () => void) => {
  try {
    fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (err) {
    failed.push(name);
    console.log(`  FAIL  ${name}\n${String((err as Error)?.message ?? err).split("\n").slice(0, 12).join("\n")}`);
  }
};

interface Picture {
  width: number;
  height: number;
  /** The colour at a pixel as #rrggbb, and how opaque it is (0 to 255). */
  at(x: number, y: number): { colour: string; alpha: number };
}

/** An 8-bit RGB or RGBA PNG without interlacing, which is what the icon script writes. */
function png(rel: string): Picture {
  const file = fs.readFileSync(path.join(APP, rel));
  assert.equal(file.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", `${rel} is a PNG`);
  const width = file.readUInt32BE(16), height = file.readUInt32BE(20);
  const [depth, type, , , interlace] = file.subarray(24, 29);
  assert.ok(depth === 8 && (type === 2 || type === 6) && interlace === 0, `${rel}: 8-bit RGB or RGBA, not interlaced`);
  const data: Buffer[] = [];
  for (let at = 8; at < file.length; at += 12 + file.readUInt32BE(at)) {
    if (file.toString("latin1", at + 4, at + 8) === "IDAT") data.push(file.subarray(at + 8, at + 8 + file.readUInt32BE(at)));
  }
  const raw = inflateSync(Buffer.concat(data));
  const bytes = type === 6 ? 4 : 3, stride = width * bytes;
  assert.equal(raw.length, height * (stride + 1), `${rel}: every row is there`);
  const pixels = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    for (let i = 0; i < stride; i += 1) {
      const left = i >= bytes ? pixels[y * stride + i - bytes] : 0;
      const up = y ? pixels[(y - 1) * stride + i] : 0;
      const corner = y && i >= bytes ? pixels[(y - 1) * stride + i - bytes] : 0;
      // Paeth: the neighbour closest to left + up - corner.
      const p = left + up - corner;
      const [pa, pb, pc] = [Math.abs(p - left), Math.abs(p - up), Math.abs(p - corner)];
      const paeth = pa <= pb && pa <= pc ? left : pb <= pc ? up : corner;
      const before = [0, left, up, (left + up) >> 1, paeth][filter];
      pixels[y * stride + i] = (raw[y * (stride + 1) + 1 + i] + before) & 0xff;
    }
  }
  return {
    width,
    height,
    at(x, y) {
      const i = y * stride + x * bytes;
      return { colour: `#${pixels.subarray(i, i + 3).toString("hex")}`, alpha: bytes === 4 ? pixels[i + 3] : 255 };
    },
  };
}

// The shapes of the mark, on the SVG's 96 by 96 field.
const svg = read("app/icon.svg");
const tag = (name: string) => new RegExp(`<${name} [^>]*/>`).exec(svg)?.[0] ?? assert.fail(`app/icon.svg has a <${name}>`);
const attr = (element: string, name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(element)?.[1] ?? assert.fail(`${element} has ${name}`);
const plate = attr(tag("rect"), "fill").toLowerCase();
const ring = { colour: attr(tag("circle"), "stroke").toLowerCase(), x: Number(attr(tag("circle"), "cx")), y: Number(attr(tag("circle"), "cy")), r: Number(attr(tag("circle"), "r")) };
const bar = { colour: attr(tag("line"), "stroke").toLowerCase(), x: (Number(attr(tag("line"), "x1")) + Number(attr(tag("line"), "x2"))) / 2, y: Number(attr(tag("line"), "y1")) };

/** The bar, both sides of the ring and its empty middle, with the mark at `scale` around the middle. */
function holdsTheMark(rel: string, scale: number) {
  const picture = png(rel);
  const colourAt = (x: number, y: number) => {
    const px = (v: number) => Math.floor(((48 + (v - 48) * scale) * picture.width) / 96);
    return picture.at(px(x), px(y)).colour;
  };
  assert.equal(colourAt(bar.x, bar.y), bar.colour, `${rel}: the bar`);
  assert.equal(colourAt(ring.x - ring.r, ring.y), ring.colour, `${rel}: the ring, left`);
  assert.equal(colourAt(ring.x + ring.r, ring.y), ring.colour, `${rel}: the ring, right`);
  assert.equal(colourAt(ring.x, ring.y), plate, `${rel}: inside the ring`);
}

const install = phoneManifest();
const file = (src: string) => `public${src}`;
const maskable = install.icons.filter((icon) => icon.purpose === "maskable");

check("the manifest: Dodd, the start address, a window without the browser's bar", () => {
  assert.equal(install.name, "Dodd");
  assert.equal(install.short_name, "Dodd");
  assert.equal(install.start_url, "/");
  assert.equal(install.display, "standalone");
});

check("every icon the manifest names exists and has the size it says", () => {
  assert.deepEqual(install.icons.map((icon) => `${icon.sizes} ${icon.purpose}`).sort(), ["192x192 any", "512x512 any", "512x512 maskable"]);
  for (const icon of install.icons) {
    assert.equal(icon.type, "image/png");
    const picture = png(file(icon.src));
    assert.equal(`${picture.width}x${picture.height}`, icon.sizes, icon.src);
  }
});

check("the icons with rounded corners hold the mark of app/icon.svg", () => {
  for (const icon of install.icons.filter((each) => each.purpose === "any")) {
    holdsTheMark(file(icon.src), 1);
    assert.equal(png(file(icon.src)).at(0, 0).alpha, 0, `${icon.src}: the corner is transparent`);
  }
});

check("maskable: the background fills the square, the whole mark stays inside the middle 80% circle", () => {
  assert.equal(maskable.length, 1);
  const rel = file(maskable[0].src);
  const picture = png(rel);
  const middle = picture.width / 2, safe = 0.4 * picture.width;
  let outside = 0, clear = 0;
  for (let y = 0; y < picture.height; y += 1) {
    for (let x = 0; x < picture.width; x += 1) {
      const { colour, alpha } = picture.at(x, y);
      if (alpha !== 255) clear += 1;
      if (Math.hypot(x + 0.5 - middle, y + 0.5 - middle) > safe && colour !== plate) outside += 1;
    }
  }
  assert.equal(clear, 0, "no transparent pixel");
  assert.equal(outside, 0, "no pixel of the mark outside the circle");
  holdsTheMark(rel, 0.9);
});

check("apple-icon: 180 by 180, no transparent pixel, the mark", () => {
  const picture = png("app/apple-icon.png");
  assert.equal(`${picture.width}x${picture.height}`, "180x180");
  let clear = 0;
  for (let y = 0; y < picture.height; y += 1) for (let x = 0; x < picture.width; x += 1) if (picture.at(x, y).alpha !== 255) clear += 1;
  assert.equal(clear, 0);
  assert.equal(picture.at(0, 0).colour, plate, "the background reaches the corner");
  holdsTheMark("app/apple-icon.png", 1);
});

check("colours are the dark tokens; the layout takes theme colour and title from the manifest", () => {
  const tokens = read("../../packages/ui/src/tokens/tokens.css");
  const canvas = /--dodd-color-canvas:\s*(#[0-9a-fA-F]{6});/.exec(tokens)?.[1];
  assert.ok(canvas, "the canvas token is a colour");
  assert.equal(install.background_color, canvas);
  assert.equal(install.theme_color, canvas);
  const layout = read("app/layout.tsx");
  assert.match(layout, /const install = phoneManifest\(\);/);
  assert.match(layout, /themeColor: install\.theme_color/);
  assert.match(layout, /appleWebApp: \{ title: install\.short_name \}/);
});

// The route answers with a promise, so the rest waits for it.
void (async () => {
  const answer = GET();
  const served = await answer.json();
  check("/manifest.webmanifest answers with it, and every page links it with its cookies", () => {
    assert.equal(answer.status, 200);
    assert.equal(answer.headers.get("content-type"), "application/manifest+json");
    assert.deepEqual(served, install);
    assert.match(read("app/layout.tsx"), /<link rel="manifest" href="\/manifest\.webmanifest" crossOrigin="use-credentials" \/>/);
    // Next would write a second link, without cookies, for a file of that name.
    assert.ok(!fs.existsSync(path.join(APP, "app/manifest.ts")));
  });

  console.log(`\nphone-install selftest: ${passed} passed, ${failed.length} failed`);
  if (failed.length) {
    console.log(`failed: ${failed.join("; ")}`);
    process.exit(1);
  }
})();
