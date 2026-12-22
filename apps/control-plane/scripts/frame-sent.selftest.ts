// Self-test: the hook that sends a page's frame before the counters (lib/frame-sent.ts) touches only
// the responses whose page asks, lets go of each one when it closes, and says so when its guard fires.
// Real HTTP on a free loopback port, compressed by the module Next compresses with.
// Run: node --import tsx scripts/frame-sent.selftest.ts

import assert from "node:assert/strict";
import http from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";
import { mock } from "node:test";
import v8 from "node:v8";
import vm from "node:vm";
import { frameSent, watchResponses } from "../lib/frame-sent";

type Handler = (res: http.ServerResponse, url: string) => unknown;

const load = createRequire(__filename);
const compression = load("next/dist/compiled/compression") as () => (req: http.IncomingMessage, res: http.ServerResponse, next: () => void) => void;

const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

/** A write as Next makes one for a page: compression holds it until it is flushed. */
function send(res: http.ServerResponse, chunk: Buffer) {
  res.write(chunk);
  (res as http.ServerResponse & { flush(): void }).flush();
}

/** Text that does not compress to nothing, the same on every call. */
function text(bytes: number, seed: number): Buffer {
  const out = Buffer.alloc(bytes);
  for (let i = 0, x = seed; i < bytes; i++) {
    x = (Math.imul(x, 1103515245) + 12345) >>> 0;
    out[i] = 97 + (x >>> 16) % 26;
  }
  return out;
}

const pieces = (body: Buffer, size: number) => Array.from({ length: Math.ceil(body.length / size) }, (_, i) => body.subarray(i * size, (i + 1) * size));

async function serve(handler: Handler): Promise<{ get: (url: string) => Promise<{ encoding: string; body: Buffer }>; stop: () => Promise<void> }> {
  const compress = compression();
  const server = http.createServer((req, res) => compress(req, res, () => void handler(res, req.url ?? "/")));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    get: (url) =>
      new Promise((resolve, reject) => {
        http
          .get({ host: "127.0.0.1", port, path: url, agent: false, headers: { "accept-encoding": "gzip" } }, (res) => {
            const chunks: Buffer[] = [];
            res.on("data", (chunk: Buffer) => chunks.push(chunk));
            res.on("end", () => resolve({ encoding: String(res.headers["content-encoding"] ?? ""), body: Buffer.concat(chunks) }));
            res.on("error", reject);
          })
          .on("error", reject);
      }),
    stop: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

// Responses of pages that never ask: a script, a picture, an event stream and a page.
const plain: Handler = async (res, url) => {
  if (url === "/script") {
    res.setHeader("content-type", "application/javascript");
    Readable.from(pieces(text(1 << 20, 1), 1 << 16)).pipe(res);
  } else if (url === "/picture") {
    res.setHeader("content-type", "image/png");
    Readable.from(pieces(text(1 << 18, 2), 1 << 14)).pipe(res);
  } else {
    res.setHeader("content-type", url === "/events" ? "text/event-stream" : "text/html");
    for (let i = 0; i < 12; i++) {
      res.write(`data: ${i} ${text(200, 3 + i).toString()}\n\n`);
      await turn();
    }
    res.end();
  }
};
const URLS = ["/script", "/picture", "/events", "/page"];

async function readAll() {
  const server = await serve(plain);
  const got = [];
  for (const url of URLS) got.push(await server.get(url));
  await server.stop();
  return got;
}

/** A timer that a request leaves running. Declared here, so it closes over nothing of the request. */
const later = () => {};

async function main() {
  const without = await readAll();
  assert.deepEqual(without.map((r) => r.encoding), ["gzip", "", "gzip", "gzip"], "the server compresses as Next does");

  watchResponses();
  const watched = await readAll();
  for (const [i, url] of URLS.entries()) {
    assert.equal(watched[i].encoding, without[i].encoding, url);
    assert.ok(watched[i].body.equals(without[i].body), `${url} leaves the server byte for byte as without the hook (${without[i].body.length} bytes, now ${watched[i].body.length})`);
  }

  // Background work that a request starts, whether its page asked or not, keeps no closed response.
  {
    const held: WeakRef<http.ServerResponse>[] = [];
    const timers: ReturnType<typeof setTimeout>[] = [];
    const closed: Promise<unknown>[] = [];
    const server = await serve(async (res, url) => {
      held.push(new WeakRef(res));
      closed.push(new Promise((resolve) => res.once("close", resolve)));
      const asked = url.endsWith("?asks") ? frameSent() : undefined;
      timers.push(setTimeout(later, 600_000));
      res.setHeader("content-type", "text/html");
      send(res, text(4000, 4));
      await asked;
      res.end(text(4000, 5));
    });
    for (let i = 0; i < 20; i++) assert.equal((await server.get(i % 2 ? "/held?asks" : "/held")).encoding, "gzip");
    await Promise.all(closed);
    await server.stop();
    v8.setFlagsFromString("--expose-gc");
    const gc = vm.runInNewContext("gc") as () => void;
    const alive = () => held.filter((ref) => ref.deref()).length;
    for (let i = 0; i < 20 && alive(); i++) {
      await turn();
      gc();
    }
    const left = alive();
    timers.forEach(clearTimeout);
    assert.equal(held.length, 20);
    assert.equal(left, 0, `${left} of 20 closed responses are still held while their timers run`);
  }

  // The guard: a line in the log when a page waits for the counters before its first byte, one per cause.
  {
    const warned: string[] = [];
    const warn = console.warn;
    console.warn = (...args: unknown[]) => void warned.push(args.join(" "));
    mock.timers.enable({ apis: ["setTimeout"] });
    try {
      const server = await serve(async (res, url) => {
        res.setHeader("content-type", "text/html");
        if (url === "/waits") {
          const sent = frameSent();
          mock.timers.tick(10_000);
          await sent;
          res.end(text(4000, 6));
        } else if (url === "/restless") {
          let done = false;
          send(res, text(4000, 7));
          const sent = frameSent();
          const more = () => {
            if (done) return;
            send(res, text(4000, 8));
            setImmediate(more);
          };
          more();
          for (let i = 0; i < 5; i++) await turn();
          mock.timers.tick(10_000);
          await sent;
          done = true;
          res.end();
        } else {
          // "/first" asks before anything is written, "/late" after the page has begun to leave.
          if (url === "/late") send(res, text(4000, 9));
          const sent = frameSent();
          if (url === "/first") send(res, text(4000, 10));
          await sent;
          mock.timers.tick(10_000);
          res.end();
        }
      });
      await server.get("/first");
      await server.get("/late");
      assert.deepEqual(warned, [], "no line when the page is sent as usual");
      await server.get("/waits");
      await server.get("/waits");
      assert.equal(warned.length, 1, `one line for two requests of one cause: ${warned.join(" | ")}`);
      assert.match(warned[0], /^\[dodd\] frame guard: .*nothing of the page had left/);
      await server.get("/restless");
      await server.get("/restless");
      assert.equal(warned.length, 2, `one line for the other cause: ${warned.join(" | ")}`);
      assert.match(warned[1], /frame guard: .*never came to rest/);
      await server.stop();
    } finally {
      mock.timers.reset();
      console.warn = warn;
    }
  }

  console.log("frame-sent selftest: ok");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
