// A made-up screenshot for the states that show or attach a picture: four rows of a list, the second one marked. A picture of one pixel can't be judged by eye.
import zlib from "node:zlib";

const WIDTH = 640;
const HEIGHT = 360;
/** [x, y, width, height, colour], painted in this order. */
const BLOCKS = [
  [0, 0, WIDTH, HEIGHT, [12, 18, 20]],
  [0, 0, WIDTH, 48, [22, 30, 33]],
  [24, 18, 140, 12, [200, 208, 210]],
  [0, 118, WIDTH, 70, [74, 52, 28]],
  ...[0, 1, 2, 3].flatMap((row) => [
    [24, 72 + row * 70, 300 - row * 40, 12, [200, 208, 210]],
    [24, 94 + row * 70, 180 + row * 25, 8, [110, 120, 124]],
    [520, 76 + row * 70, 96, 14, row === 1 ? [226, 160, 84] : [70, 80, 84]],
  ]),
];

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(zlib.crc32(body), body.length + 4);
  return out;
}

function draw() {
  const line = WIDTH * 3 + 1; // the first byte of a line names its filter: 0, none
  const pixels = Buffer.alloc(line * HEIGHT);
  for (const [left, top, width, height, colour] of BLOCKS)
    for (let y = top; y < top + height; y++) for (let x = left; x < left + width; x++) pixels.set(colour, y * line + 1 + x * 3);
  const head = Buffer.alloc(13);
  head.writeUInt32BE(WIDTH, 0);
  head.writeUInt32BE(HEIGHT, 4);
  head.set([8, 2], 8); // 8 bits a colour, RGB
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", head), chunk("IDAT", zlib.deflateSync(pixels)), chunk("IEND", Buffer.alloc(0))]);
}

export const PNG = draw();
