// Self-test: the hook that sends a page's frame before the counters (lib/frame-sent.ts) touches only
// the responses whose page asks, never gives one request anything of another, lets go of each response when
// it closes, and says so when its guard fires.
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
import { gunzipSync } from "node:zlib";
import { frameSent, watchResponses } from "../lib/frame-sent";

/** `left` settles once a piece of the page, longer than gzip's header, has reached the connection. */
type Handler = (res: http.ServerResponse, url: string, left: Promise<void>) => unknown;

const load = createRequire(__filename);
const compression = load("next/dist/compiled/compression") as () => (req: http.IncomingMessage, res: http.ServerResponse, next: () => void) => void;

const turn = () => new Promise<void>((resolve) => setImmediate(resolve));
const signal = () => {
  let go!: () => void;
  const done = new Promise<void>((resolve) => (go = resolve));
  return { go, done };
};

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

type Answer = { encoding: string; body: Buffer; reused: boolean };

async function serve(handler: Handler) {
  const compress = compression();
  const server = http.createServer((req, res) => {
    // Under the compression, so it sees what reaches the connection.
    const left = signal();
    const write = res.write as (...args: unknown[]) => boolean;
    res.write = function (this: http.ServerResponse, ...args: unknown[]): boolean {
      const flowing = write.apply(this, args);
      if (((args[0] as { length?: number } | undefined)?.length ?? 0) > 10) left.go();
      return flowing;
    } as http.ServerResponse["write"];
    compress(req, res, () => void handler(res, req.url ?? "/", left.done));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const options = (path: string, agent?: http.Agent) => ({ host: "127.0.0.1", port, path, agent: agent ?? false, headers: { "accept-encoding": "gzip" } });
  return {
    /** `received` is told how many bytes of the body the client has, each time more arrive. */
    get: (url: string, agent?: http.Agent, received?: (bytes: number) => void) =>
      new Promise<Answer>((resolve, reject) => {
        const request = http.get(options(url, agent), (res) => {
          const chunks: Buffer[] = [];
          let bytes = 0;
          res.on("data", (chunk: Buffer) => {
            chunks.push(chunk);
            received?.((bytes += chunk.length));
          });
          res.on("end", () => resolve({ encoding: String(res.headers["content-encoding"] ?? ""), body: Buffer.concat(chunks), reused: request.reusedSocket }));
          res.on("error", reject);
        });
        request.on("error", reject);
      }),
    /** A client that goes away before the page has ended: when `go` settles, or else on the first data. */
    abort: (url: string, go?: Promise<void>) =>
      new Promise<void>((resolve) => {
        const request = http.get(options(url), (res) => {
          res.on("error", () => {});
          res.on("data", () => {
            if (!go) request.destroy();
          });
        });
        request.on("error", () => {});
        request.on("close", () => resolve());
        void go?.then(() => request.destroy());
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

// A page that asks for the counters beside one that does not.
const frameOf = (n: number) => text(6000, 100 + n);
const restOf = (n: number) => text(3000, 200 + n);
const plainBody = (n: number) => Buffer.concat([frameOf(n), restOf(n), Buffer.from(`end of page ${n}`)]);
const askedBody = (n: number) => Buffer.concat([frameOf(n), Buffer.from(`counters of page ${n}`)]);
/** Set while the two are in flight together: they then take their steps in turns. */
let together: Record<"asked" | "written" | "answered", ReturnType<typeof signal>> | undefined;
/** For each asking page: had its counters been let go before anything of its own was written? */
const early: boolean[] = [];

const pair: Handler = async (res, url) => {
  const [, kind, id] = url.split("/");
  const n = Number(id);
  res.setHeader("content-type", "text/html");
  if (kind === "plain") {
    await together?.asked.done;
    send(res, frameOf(n));
    await turn();
    send(res, restOf(n));
    together?.written.go();
    await together?.answered.done;
    res.end(`end of page ${n}`);
  } else {
    let resolved = false;
    const sent = frameSent().then(() => void (resolved = true));
    together?.asked.go();
    await together?.written.done;
    for (let i = 0; i < 5; i++) await turn();
    early.push(resolved);
    send(res, frameOf(n));
    await sent;
    res.end(`counters of page ${n}`);
    together?.answered.go();
  }
};

/** The pages that never ask, each read on its own. */
async function readPlain() {
  const server = await serve(pair);
  const got = new Map<number, Buffer>();
  for (const n of [2, 4, 6]) got.set(n, (await server.get(`/plain/${n}`)).body);
  await server.stop();
  return got;
}

/** A timer that a request leaves running. Declared here, so it closes over nothing of the request. */
const later = () => {};

async function main() {
  const without = await readAll();
  const alone = await readPlain();
  assert.deepEqual(without.map((r) => r.encoding), ["gzip", "", "gzip", "gzip"], "the server compresses as Next does");

  watchResponses();
  const watched = await readAll();
  for (const [i, url] of URLS.entries()) {
    assert.equal(watched[i].encoding, without[i].encoding, url);
    assert.ok(watched[i].body.equals(without[i].body), `${url} leaves the server byte for byte as without the hook (${without[i].body.length} bytes, now ${watched[i].body.length})`);
  }

  // A page that asks and one that does not, at the same time and then in turn on one reused connection:
  // each gets its own bytes and its own counters, and nothing another response writes counts for it.
  {
    const warned: unknown[] = [];
    const warn = console.warn;
    console.warn = (...args: unknown[]) => void warned.push(args);
    try {
      const server = await serve(pair);
      const own = (answer: Answer, n: number, asks: boolean) => {
        assert.ok(gunzipSync(answer.body).equals(asks ? askedBody(n) : plainBody(n)), `page ${n} has its own content and nothing else`);
        if (!asks) assert.ok(answer.body.equals(alone.get(n)!), `page ${n} leaves byte for byte as when read alone without the hook`);
      };

      together = { asked: signal(), written: signal(), answered: signal() };
      const [asking, beside] = await Promise.all([server.get("/asks/1"), server.get("/plain/2")]);
      together = undefined;
      own(asking, 1, true);
      own(beside, 2, false);

      const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
      const inTurn: Answer[] = [];
      for (const url of ["/asks/3", "/plain/4", "/asks/5", "/plain/6"]) inTurn.push(await server.get(url, agent));
      agent.destroy();
      await server.stop();
      assert.deepEqual(inTurn.map((a) => a.reused), [false, true, true, true], "one connection carried all four");
      inTurn.forEach((answer, i) => own(answer, i + 3, i % 2 === 0));
      assert.deepEqual(early, [false, false, false], "each asking page waited for its own frame");
      assert.deepEqual(warned, [], "and none of them for the guard");
    } finally {
      console.warn = warn;
    }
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
      if (!url.startsWith("/leaves")) res.end(text(4000, 5));
    });
    for (let i = 0; i < 20; i++) {
      const query = i % 2 ? "?asks" : "";
      // Every fifth client goes away before its page has ended.
      if (i % 5 === 4) await server.abort(`/leaves${query}`);
      else assert.equal((await server.get(`/held${query}`)).encoding, "gzip");
    }
    await Promise.all(closed);
    await server.stop();
    v8.setFlagsFromString("--expose-gc");
    const gc = vm.runInNewContext("gc") as () => void;
    const alive = () => held.filter((ref) => ref.deref()).length;
    // A compression still running for a client that went away holds its response a while on a slow machine.
    for (const until = Date.now() + 10_000; alive() && Date.now() < until; ) {
      await new Promise((resolve) => setTimeout(resolve, 10));
      gc();
    }
    const left = alive();
    timers.forEach(clearTimeout);
    assert.equal(held.length, 20);
    assert.equal(left, 0, `${left} of 20 closed responses are still held while their timers run`);
  }

  // A page that asks late, and one whose response closes, are let go at once, so the guard never gives way.
  // Real timers: without its branch in the hook, each of the three waits 10 s and leaves the guard's line.
  // This stands before the guard's own case, which would have used up the one line per cause.
  {
    const warned: unknown[] = [];
    const warn = console.warn;
    console.warn = (...args: unknown[]) => void warned.push(args.join(" "));
    try {
      const [received, closing, asking, afterClose, onClose] = [signal(), signal(), signal(), signal(), signal()];
      const server = await serve(async (res, url) => {
        res.setHeader("content-type", "text/html");
        if (url === "/late") {
          send(res, text(4000, 11));
          await received.done;
          await frameSent();
          res.end();
        } else if (url === "/closed") {
          // Asks only once its client has gone, with nothing of the page written.
          const closed = new Promise((resolve) => res.once("close", resolve));
          closing.go();
          await closed;
          await frameSent();
          afterClose.go();
        } else {
          // Asks, and then its client goes away with nothing of the page written.
          const sent = frameSent();
          asking.go();
          await sent;
          onClose.go();
        }
      });
      await server.get("/late", undefined, (bytes) => bytes > 10 && received.go());
      await server.abort("/closed", closing.done);
      await afterClose.done;
      await server.abort("/gone", asking.done);
      await onClose.done;
      await server.stop();
      assert.deepEqual(warned, [], "asked after the page had begun to leave, after the close and before it");
    } finally {
      console.warn = warn;
    }
  }

  // The guard: a line in the log when a page waits for the counters before its first byte, one per cause.
  {
    const warned: string[] = [];
    const warn = console.warn;
    console.warn = (...args: unknown[]) => void warned.push(args.join(" "));
    mock.timers.enable({ apis: ["setTimeout"] });
    try {
      const server = await serve(async (res, url, left) => {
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
          // Compression answers when it answers: the page has begun to leave only now.
          await left;
          mock.timers.tick(10_000);
          await sent;
          done = true;
          res.end();
        } else {
          // "/first" asks before anything is written.
          const sent = frameSent();
          send(res, text(4000, 10));
          await sent;
          mock.timers.tick(10_000);
          res.end();
        }
      });
      await server.get("/first");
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
