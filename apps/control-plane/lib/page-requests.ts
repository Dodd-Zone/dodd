// Tells the activity log which requests the dashboard's own page sent: what is recorded while one is served
// is the owner's ("me" in the feed). A script's or an agent's call of the same route isn't.

import diagnosticsChannel from "node:diagnostics_channel";
import type { IncomingMessage } from "node:http";
import { enterRequest } from "@dodd/tasks";
import { sameOriginBrowserRequest } from "@/lib/dashboard-request";

const marked = globalThis as { __doddPageRequestsMarked?: boolean };

/** Once per server process, from instrumentation.ts: the channel fires before the server hands a request on. */
export function markPageRequests(): void {
  if (marked.__doddPageRequestsMarked) return;
  marked.__doddPageRequestsMarked = true;
  diagnosticsChannel.subscribe("http.server.request.start", (message) => {
    const { request } = message as { request: IncomingMessage };
    const get = (name: string) => {
      const value = request.headers[name];
      return typeof value === "string" ? value : null;
    };
    enterRequest(sameOriginBrowserRequest({ headers: { get } } as Request));
  });
}
