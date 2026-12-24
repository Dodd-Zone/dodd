// What the two specs of the Sessions page share: dashboards over made-up homes of their own.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { dashboardEnv, startDashboard } from "../../../../ops/scripts/lib/dashboard-harness.mjs";
import { files } from "../fixtures/sessions.mjs";
import { rows } from "./list-page.mjs";

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

/** `serve(name, write)` starts one, `homesOf(name)` is where its sessions lie, and `stop()` ends them all. */
export function sessionDashboards(prefix) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  const homesOf = (name) => path.join(root, name, "homes");
  const started = [];
  let alive;
  return {
    homesOf,
    async serve(name, write) {
      const ws = path.join(root, name, "ws");
      fs.mkdirSync(ws, { recursive: true });
      const none = Object.fromEntries(["AGY_HOME", "ANTIGRAVITY_HOME"].map((key) => [key, path.join(homesOf(name), key)]));
      const dashboard = await startDashboard({ app, env: dashboardEnv({ home: ws, dist: ".next-e2e", extra: { DODD_WIDGET: "0", ...none, ...write(ws, homesOf(name)) } }) });
      started.push(dashboard);
      return dashboard;
    },
    /** A session that nobody writes again counts as working for 10 minutes. */
    keepAlive(name) {
      const { retry } = files(homesOf(name));
      alive = setInterval(() => fs.utimesSync(retry, new Date(), new Date()), 60_000);
    },
    stop() {
      clearInterval(alive);
      for (const dashboard of started) dashboard.stop();
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    },
  };
}

export const row = (page, words) => rows(page).filter({ hasText: words }).first();
export const query = (page) => decodeURIComponent(new URL(page.url()).search);
/** The words for a session that is not on this computer. */
export const NO_TRANSCRIPT = "This session has no transcript on this computer";
