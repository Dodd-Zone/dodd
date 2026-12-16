import { fileURLToPath } from "node:url";
import path from "node:path";
import { builtinModules } from "node:module";
import { aliasLegacyEnv } from "../../ops/scripts/lib/legacy-names.mjs";
import { RuntimeImportMetaPlugin } from "./runtime-import-meta.mjs";

// Pre-rename JARVIS_* variables (core 0.2.0) still apply: copied to DODD_* once,
// here, before the server and the embedded scheduler read them.
aliasLegacyEnv();

const here = path.dirname(fileURLToPath(import.meta.url));

// Every node builtin, bare and node:-prefixed. The embedded scheduler's transitive
// deps import builtins both ways (node-cron -> bare `path`; claude-runner ->
// `node:child_process`), and this transpilePackages setup fails to treat them as
// externals in the instrumentation compilation. On the server target they must
// always be external, so we externalize the whole set explicitly.
// Prefix-only builtins (node:sqlite, used by the scheduler lease) are listed in
// builtinModules only on some Node versions, so they are added explicitly.
const nodeBuiltins = new Set([
  ...builtinModules,
  ...builtinModules.map((m) => `node:${m}`),
  "node:sqlite",
  "node:sea",
  "node:test",
]);

/** @type {import('next').NextConfig} */
// transpilePackages lets Next compile the @dodd/* workspace packages straight
// from their TS source (exports -> ./src/index.ts), preserving the monorepo's
// "consumed as TS source, no separate build" ethos within Next's bundler.
// @dodd/jobs pulls run-state, job-config, claude-runner, core-lib transitively,
// so all of them must be listed.
const nextConfig = {
  // Build output dir. Overridable so a second `next dev` can run alongside the
  // live one without the two fighting over `.next`. The live dashboard IS the
  // scheduler (see instrumentation.ts), so UI iteration must never require
  // restarting it:
  //   DODD_DIST_DIR=.next-ui DODD_SCHEDULER=0 pnpm exec next dev -p 38473
  distDir: process.env.DODD_DIST_DIR || ".next",
  // Pin the monorepo root for file-tracing — silences the multi-lockfile warning
  // (the legacy Express app leaves a gitignored package-lock.json here).
  outputFileTracingRoot: path.join(here, "..", ".."),
  // better-sqlite3 is a native module (reached via @dodd/run-state). Next must
  // NOT bundle it — bundling breaks its bindings lookup (`new Database()` throws
  // "Cannot read properties of undefined (reading 'indexOf')"). Externalize it so
  // it's required normally at runtime.
  serverExternalPackages: ["better-sqlite3"],
  reactStrictMode: true,
  // Opt-in skip for disposable verification builds (e2e / core-only smoke) when `pnpm -r typecheck` runs separately.
  ...(process.env.DODD_SKIP_BUILD_TYPECHECK === "1"
    ? { typescript: { ignoreBuildErrors: true }, eslint: { ignoreDuringBuilds: true } }
    : {}),
  // The old addresses of the investigation workbench redirect here, in Next's router, before any route
  // (and its loading.tsx) renders: one 307, no streamed shell and no second document. The query string
  // passes through untouched. The Location is relative, so a gateway in front of the dashboard (a
  // remote-access pack) never sends the browser to the loopback address. The destination is
  // INVESTIGATIONS_PATH in lib/investigation-routes.ts; the pages under app/ answer the same
  // redirect as a fallback, and scripts/legacy-redirects.selftest.ts pins the two together.
  // Lesson approval and the knowledge-update review moved from the Library to Review in v0.53 (Q84): the
  // old addresses keep working (old session logs, the lessons CLI's printed page, bookmarks); a #lesson-id
  // fragment stays with the browser. A browser that asks for /favicon.ico by habit is sent to the icon
  // app/icon.svg serves, instead of a 404 in the console on every first load.
  async redirects() {
    return [
      { source: "/favicon.ico", destination: "/icon.svg", permanent: false },
      ...["/investigations", "/library/investigations"].map((source) => ({ source, destination: "/missions/investigations", permanent: false })),
      { source: "/library/project-context/updates", destination: "/review/updates", permanent: false },
      { source: "/library/lessons", has: [{ type: "query", key: "tab", value: "pending" }], destination: "/review/lessons", permanent: false },
    ];
  },
  transpilePackages: [
    "@dodd/jobs",
    "@dodd/run-state",
    "@dodd/job-config",
    "@dodd/claude-runner",
    "@dodd/core-lib",
    "@dodd/roadmaps",
    "@dodd/tasks",
    // Plain ESM with hand-written types (the plugin hooks run it with no build step).
    "@dodd/lessons",
    "@dodd/activation",
  ],
  // The embedded scheduler (instrumentation.ts -> @dodd/jobs) drags node-only
  // code into a webpack bundle that serverExternalPackages does NOT cover for the
  // instrumentation compilation. Two things break and are externalized here so
  // they resolve as normal runtime requires instead of being bundled:
  //   1. better-sqlite3 — native addon; bundling dies on its `bindings` -> `fs`.
  //   2. node: builtins — this transpilePackages setup doesn't handle the `node:`
  //      scheme ("Unhandled scheme"); @dodd/claude-runner uses node:child_process
  //      / node:fs etc. On the server target these are always external anyway.
  //   3. Production server builds resolve `import.meta.url` at run time from where the
  //      server runs, not the build folder, so a built .next can be served from another
  //      folder (release artifacts). See runtime-import-meta.mjs.
  webpack: (config, { isServer, dev, nextRuntime }) => {
    if (isServer && !dev) {
      config.plugins.push(new RuntimeImportMetaPlugin({ dashboardDir: here, coreRoot: path.join(here, "..", ".."), edge: nextRuntime === "edge" }));
    }
    if (isServer) {
      const existing = Array.isArray(config.externals)
        ? config.externals
        : config.externals
          ? [config.externals]
          : [];
      config.externals = [
        ...existing,
        { "better-sqlite3": "commonjs better-sqlite3" },
        ({ request }, cb) =>
          request && nodeBuiltins.has(request) ? cb(null, `commonjs ${request}`) : cb(),
      ];
    }
    return config;
  },
};

export default nextConfig;
