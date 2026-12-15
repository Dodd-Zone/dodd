// Relocatable production builds: `import.meta.url` resolved where the server runs.
//
// Webpack replaces `import.meta.url` with the build folder's `file://` URL. A `.next`
// built in one folder and served from another (a release artifact, a versions-layout
// folder) would then read core files (lib/config.ts ROOT and DASHBOARD_DIR, the
// createRequire and HERE lookups in core-lib, lessons, view-kit and the jobs service)
// from the build folder, which may be gone or hold another version.
//
// In the Node server compilation this plugin replaces every `import.meta.url` with
// `globalThis.__doddImportMetaUrl("<module path relative to the dashboard folder>")`.
// That helper is defined by a few lines at the top of each emitted server file, where
// Node's own `require` and `__dirname` are in scope (inside a module they can be
// shadowed: frontmatter.mjs declares `require`, lib/config.ts `__dirname`). On first
// use it walks up from that file (<dashboard>/<distDir>/server/...) to the folder that
// holds next.config.mjs, and joins the relative path to it. Build and run trees have
// the same layout, so the result is the module's URL in the running tree; in the
// folder it was built in, it is the URL webpack would have inlined.
//
// The edge compilation has no file system and never runs these modules (instrumentation.ts
// returns first on edge), so it gets an inert placeholder URL instead of the build path.
// `next dev` is left alone: a dev build always runs where it was built.
// ops/scripts/relocated-build-smoke.mjs fails if a build folder URL is left in .next/server.

import fs from "node:fs";
import path from "node:path";

const NAME = "DoddRuntimeImportMeta";
/** Placeholder root for the edge compilation; never a real folder. */
export const EDGE_PLACEHOLDER = "file:///__dodd_edge_runtime__/";

/**
 * Prepended to every emitted Node server file. `typeof` guards keep it inert where a file
 * is evaluated without CommonJS (Next reads some manifests in a vm context).
 */
export const BANNER =
  "typeof __dirname==\"string\"&&typeof require==\"function\"&&(globalThis.__doddImportMetaUrl??=((d,r)=>{let root;" +
  "return rel=>{const p=r(\"node:path\");if(root===undefined){const f=r(\"node:fs\");" +
  "for(let x=d;;){if(f.existsSync(p.join(x,\"next.config.mjs\"))){root=x;break}const u=p.dirname(x);" +
  "if(u===x)throw new Error(\"dodd: no next.config.mjs above \"+d);x=u}}" +
  "return r(\"node:url\").pathToFileURL(p.join(root,rel)).href}})(__dirname,require));";

/** The code that replaces `import.meta.url` in a module at `rel` (POSIX, relative to the dashboard folder). */
export function runtimeUrlExpression(rel, edge = false) {
  if (edge) return JSON.stringify(EDGE_PLACEHOLDER + rel.replace(/^(\.\.\/)+/, ""));
  return `globalThis.__doddImportMetaUrl(${JSON.stringify(rel)})`;
}

/**
 * The module's path relative to the dashboard folder, POSIX, or null when the module is
 * outside the core (then webpack's own handling stays; the core can't relocate it).
 */
export function relativeModulePath(resource, dashboardDir, coreRoot, p = path) {
  const file = String(resource).split("?")[0];
  const fromCore = p.relative(coreRoot, file);
  if (!fromCore || fromCore.startsWith("..") || p.isAbsolute(fromCore)) return null;
  return p.relative(dashboardDir, file).split(p.sep).join("/");
}

export class RuntimeImportMetaPlugin {
  /** @param {{ dashboardDir: string, coreRoot: string, edge: boolean }} options */
  constructor({ dashboardDir, coreRoot, edge }) {
    // Webpack resolves module paths through symlinks; compare against the same real paths.
    this.dashboardDir = fs.realpathSync.native(dashboardDir);
    this.coreRoot = fs.realpathSync.native(coreRoot);
    this.edge = edge;
  }

  apply(compiler) {
    const { BannerPlugin, dependencies } = compiler.webpack;
    if (!this.edge) {
      new BannerPlugin({ banner: BANNER, raw: true, entryOnly: false, test: /\.js$/ }).apply(compiler);
    }
    // Options plugins are applied before webpack's own ImportMetaPlugin, so this
    // expression hook runs first and its `true` stops the build-time literal.
    compiler.hooks.compilation.tap(NAME, (compilation, { normalModuleFactory }) => {
      const onParser = (parser) => {
        parser.hooks.expression.for("import.meta.url").tap(NAME, (expr) => {
          const module = parser.state.module;
          const rel = module?.resource && relativeModulePath(module.resource, this.dashboardDir, this.coreRoot);
          if (!rel) return undefined;
          const dep = new dependencies.ConstDependency(runtimeUrlExpression(rel, this.edge), expr.range);
          dep.loc = expr.loc;
          module.addPresentationalDependency(dep);
          return true;
        });
      };
      for (const type of ["javascript/auto", "javascript/esm", "javascript/dynamic"]) {
        normalModuleFactory.hooks.parser.for(type).tap(NAME, onParser);
      }
    });
  }
}
