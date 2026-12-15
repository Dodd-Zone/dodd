import fs from "node:fs";
import path from "node:path";
import { CONTENT_ROOT, STATE_ROOT } from "@/lib/config";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const encoder = new TextEncoder();
  const dirs = [
    path.join(CONTENT_ROOT, "roadmaps"),
    path.join(CONTENT_ROOT, "tasks"),
    path.join(STATE_ROOT, "decisions"),
    path.join(STATE_ROOT, "presence"),
  ].filter((d) => fs.existsSync(d));

  let closed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let ping: ReturnType<typeof setInterval> | null = null;
  const watchers: fs.FSWatcher[] = [];
  let onAbort: (() => void) | null = null;

  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (onAbort) req.signal.removeEventListener("abort", onAbort);
    if (timer) clearTimeout(timer);
    if (ping) clearInterval(ping);
    for (const w of watchers) {
      try {
        w.close();
      } catch {
        /* ignore */
      }
    }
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
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => send(`data: ${Date.now()}\n\n`), 400);
      };

      for (const dir of dirs) {
        try {
          const w = fs.watch(dir, { recursive: true, persistent: false }, (_ev, file) => {
            if (!file || /\.(yaml|yml|json|jsonl|md)$/i.test(String(file))) schedule();
          });
          w.on("error", () => {
            /* ignore watcher errors */
          });
          watchers.push(w);
        } catch {
          /* ignore unwatched dirs */
        }
      }

      send(": connected\n\n");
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
