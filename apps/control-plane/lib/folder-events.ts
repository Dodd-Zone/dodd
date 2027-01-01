import fs from "node:fs";
import path from "node:path";
import { hearChanges, timeOf } from "./heard-changes";

/** An event stream (Server-Sent Events) with one message a moment after a data file in `folders` changed, until the page goes away. The first message says when the last change was, for a page that was read before it; the first stream of a large folder takes a moment for that. A folder that isn't there is not watched. `files`: which ones count. `wait`: for folders where something changes all the time, one message at most in so many ms. `moved`: a number that is another one after a real change, for a reader whose own reading would send the next message. `file`: one file outside those folders, looked at every second. */
export function folderEvents(req: Request, folders: readonly string[], { files = /\.(yaml|yml|json|jsonl|md)$/i, wait, moved, file }: { files?: RegExp; wait?: number; moved?: () => number; file?: string } = {}): Response {
  const encoder = new TextEncoder();
  const dirs = folders.filter((d) => fs.existsSync(d));

  let closed = false;
  let last = moved?.();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let ping: ReturnType<typeof setInterval> | null = null;
  const heard: ReturnType<typeof hearChanges>[] = [];
  /** A folder that can't be watched: nobody knows what changed in it. */
  let blind = false;
  let onAbort: (() => void) | null = null;
  let onFile: ((now: fs.Stats, before: fs.Stats) => void) | null = null;

  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (onAbort) req.signal.removeEventListener("abort", onAbort);
    if (timer) clearTimeout(timer);
    if (ping) clearInterval(ping);
    if (file && onFile) fs.unwatchFile(file, onFile);
    for (const h of heard) h.close();
  };

  const stream = new ReadableStream({
    start(controller) {
      const send = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          closeStream();
        }
      };

      const closeStream = () => {
        cleanup();
        try {
          controller.close();
        } catch {
          /* ignore */
        }
      };

      const schedule = () => {
        if (timer && wait) return;
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          timer = null;
          const now = moved?.();
          if (moved && now === last) return;
          last = now;
          send(`data: ${Date.now()}\n\n`);
        }, wait ?? 400);
      };

      for (const dir of dirs) {
        try {
          heard.push(hearChanges(dir, files, schedule));
        } catch {
          blind = true;
        }
      }

      if (file) {
        onFile = (now, before) => { if (now.mtimeMs !== before.mtimeMs || now.size !== before.size) schedule(); };
        fs.watchFile(file, { persistent: false, interval: 1000 }, onFile);
      }

      // Heard from now on, so nothing is missed while the last change is looked up.
      const lastChange = async () => moved ? moved() : blind ? Date.now() : Math.max(0, ...file ? [timeOf(file), timeOf(path.dirname(file))] : [], ...await Promise.all(heard.map((h) => h.last())));
      void lastChange().catch(() => Date.now()).then((at) => send(`: connected\ndata: ${Math.ceil(at)}\n\n`));
      ping = setInterval(() => send(": ping\n\n"), 25_000);
      onAbort = closeStream;
      req.signal.addEventListener("abort", onAbort);
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
