// Preloaded into a dashboard of the test workspace and its child processes (NODE_OPTIONS=--require, e2e/lab/open.mjs): it runs on a made-up
// computer. Its clock stands at DODD_LAB_NOW, so "3h ago" is the same words on every run, while timers go on as usual; and the user of this
// computer, whom the menu names where a workspace names no owner, is made up too. With DODD_LAB_IDS, for a program that writes a workspace,
// the random ids are counted instead, so they are the same on every run. And nobody can update, restart or run a job of this checkout from it.
"use strict";

const os = require("node:os");
const { syncBuiltinESMExports } = require("node:module");

const at = Date.parse(process.env.DODD_LAB_NOW ?? "");
if (at) {
  const Real = Date;
  globalThis.Date = new Proxy(Real, {
    apply: () => new Real(at).toString(),
    construct: (_, args, target) => Reflect.construct(Real, args.length ? args : [at], target),
    get: (_, key) => (key === "now" ? () => at : Reflect.get(Real, key)),
  });
  const { userInfo } = os;
  os.userInfo = (options) => ({ ...userInfo(options), username: "Avery Lane" });
  if (process.env.DODD_LAB_IDS) {
    let ids = 0;
    require("node:crypto").randomUUID = () => `00000000-0000-4000-8000-${String(++ids).padStart(12, "0")}`;
  }
  const { Server } = require("node:http");
  const { emit } = Server.prototype;
  Server.prototype.emit = function (event, request, response) {
    if (event !== "request" || request.method === "GET" || !/^\/api\/(install\/|jobs\/[^/]+\/trigger)/.test(request.url)) return emit.apply(this, arguments);
    response.writeHead(403, { "content-type": "application/json" });
    response.end(JSON.stringify({ error: "The test workspace starts no job and no update, and doesn't restart." }));
    return true;
  };
  syncBuiltinESMExports();
}
