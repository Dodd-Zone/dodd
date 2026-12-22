// When the frame of a page has been handed to its connection.
//
// The shell's counters are worked out only after that (lib/data/server.ts): much of their work is
// synchronous and holds the one Node process, so whatever is still inside the server by then waits
// for all of it. A fixed head start cannot promise this: it also runs out while the page's own work
// holds the process (T-0437).
//
// instrumentation.ts calls watchResponses() before the server takes requests. It and the page code are
// built into separate bundles, so what the two share hangs on globalThis.

import { AsyncLocalStorage } from "node:async_hooks";
import { subscribe } from "node:diagnostics_channel";
import type { ServerResponse } from "node:http";
import zlib from "node:zlib";

/** gzip hands over its 10-byte header on its own, before anything of the page. */
const HEADER_BYTES = 10;
/** Not a head start but a guard against a deadlock: a response that is only sent whole (Next does that
 *  for some crawlers) while its page waits for the counters. */
const NEVER_SENT_MS = 10_000;
/** A request that arrived before the server was watched. */
const UNWATCHED_MS = 50;

type Zip = { flush(done: () => void): void };

interface Reply {
  /** The compression of this response, once Next has set one up. */
  zip?: Zip;
  /** Pieces written to the connection so far. */
  writes: number;
  /** Settles when the first part of the page has left, or the response closed. */
  sent: Promise<void>;
}

interface Shared {
  current: AsyncLocalStorage<Reply>;
  watching: boolean;
}

const KEY = Symbol.for("dodd.frame-sent");
const host = globalThis as unknown as { [KEY]?: Shared };
const shared = (host[KEY] ??= { current: new AsyncLocalStorage<Reply>(), watching: false });

const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

/** Until everything the page had ready is on the connection: the frame, and the data the browser takes
 *  it over with. Next writes that data one task after the HTML, and compression works through its input
 *  piece by piece, so: flush it, and repeat while that still put something on the connection. The last
 *  turn also lets Node send a write it holds back until the next tick. */
async function drained(reply: Reply): Promise<void> {
  let seen: number;
  do {
    seen = reply.writes;
    await turn();
    const { zip } = reply;
    if (zip) await new Promise<void>((resolve) => zip.flush(resolve));
    await turn();
  } while (reply.writes !== seen);
}

/** Watched from the start of the request, so the writes seen here are the ones that go to the
 *  connection, after Next's compression. */
function follow(response: ServerResponse): Reply {
  const reply: Reply = { writes: 0, sent: Promise.resolve() };
  reply.sent = new Promise<void>((resolve) => {
    const write = response.write as (...args: unknown[]) => boolean;
    let begun = false;
    response.write = function (this: ServerResponse, ...args: unknown[]): boolean {
      const flowing = write.apply(this, args);
      reply.writes += 1;
      if (!begun && ((args[0] as { length?: number } | undefined)?.length ?? 0) > HEADER_BYTES) {
        begun = true;
        void drained(reply).then(resolve);
      }
      return flowing;
    } as ServerResponse["write"];
    response.once("close", () => resolve());
  });
  return reply;
}

export function watchResponses(): void {
  if (shared.watching) return;
  shared.watching = true;
  // Published right before the server hands the request on, in the same call: what follows sees it.
  subscribe("http.server.request.start", (message) => {
    shared.current.enterWith(follow((message as { response: ServerResponse }).response));
  });
  // Next asks zlib for a response's compression in the context of its request. zlib defines these two
  // read-only, so an assignment throws.
  const makers = zlib as unknown as Record<"createGzip" | "createDeflate", (...args: unknown[]) => Zip>;
  for (const name of ["createGzip", "createDeflate"] as const) {
    const make = makers[name];
    Object.defineProperty(zlib, name, {
      configurable: true,
      enumerable: true,
      writable: true,
      value: function (this: unknown, ...args: unknown[]): Zip {
        const zip = make.apply(this, args);
        const reply = shared.current.getStore();
        if (reply) reply.zip = zip;
        return zip;
      },
    });
  }
}

/** Resolves once the frame of the current request's page is on its way. */
export function frameSent(): Promise<void> {
  const reply = shared.current.getStore();
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, reply ? NEVER_SENT_MS : UNWATCHED_MS);
    void reply?.sent.then(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}
