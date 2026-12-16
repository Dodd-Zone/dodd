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
// After minification, each emitted server chunk file gets a short header (after its
// #! line and directive prologue, so the file stays strict) that defines the helper.
// The header runs where Node's own `require` and `__dirname` are in scope (inside a
// module they can be shadowed: frontmatter.mjs declares `require`, lib/config.ts
// `__dirname`). Each header carries that file's exact depth below the dashboard
// folder, measured at build time, so the helper finds the dashboard folder without
// searching, and refuses (throws) unless that folder holds a next.config.mjs file.
// Build and run trees have the same layout, so the result is the module's URL in the
// running tree; in the folder it was built in, it is the URL webpack would have inlined.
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
/** Text every header contains; the smoke finds headers by it. */
export const BANNER_MARK = "globalThis.__doddImportMetaUrl??=";

/**
 * The header for a server file `up` (POSIX, e.g. "../../..") below the dashboard folder.
 * `typeof` guards keep it inert where a file is evaluated without CommonJS.
 */
export function bannerFor(up) {
  return (
    "typeof __dirname==\"string\"&&typeof require==\"function\"&&(" + BANNER_MARK + "((d,r,up)=>{let root;" +
    "return rel=>{const p=r(\"node:path\");if(root===undefined){const f=r(\"node:fs\"),x=p.resolve(d,up);let ok=false;" +
    "try{ok=f.statSync(p.join(x,\"next.config.mjs\")).isFile()}catch{}" +
    "if(!ok)throw new Error(\"dodd: no next.config.mjs in \"+x+\" (the dashboard folder of \"+d+\")\");root=x}" +
    "return r(\"node:url\").pathToFileURL(p.join(root,rel)).href}})(__dirname,require," + JSON.stringify(up) + "));\n"
  );
}

const SKIP_RE = /(?:\s|\/\*[\s\S]*?\*\/|\/\/[^\n]*)*/y;
const STRING_RE = /"((?:[^"\\\r\n]|\\.)*)"|'((?:[^'\\\r\n]|\\.)*)'/y;
// A directive ends at ";", at the end of the code, or at a line break before a token that
// cannot continue the expression (automatic semicolon insertion).
const DIRECTIVE_END_RE = /[ \t]*(?:;|(?=\r?\n\s*[^\s.([+\-*/%,?:=<>&|^`])|$)/y;

/**
 * The directive prologue starting at `from` (after whitespace and comments): the directives
 * in it ("use strict", "use client", ...), where it ends, and whether its last directive
 * ends with ";".
 */
export function directivePrologue(code, from = 0) {
  const dirs = [];
  let end = from;
  let semi = true;
  for (let pos = from; ; ) {
    SKIP_RE.lastIndex = pos;
    SKIP_RE.exec(code);
    STRING_RE.lastIndex = SKIP_RE.lastIndex;
    const str = STRING_RE.exec(code);
    if (!str) break;
    DIRECTIVE_END_RE.lastIndex = STRING_RE.lastIndex;
    const close = DIRECTIVE_END_RE.exec(code);
    if (!close) break;
    dirs.push(str[1] ?? str[2]);
    end = pos = DIRECTIVE_END_RE.lastIndex;
    semi = close[0].trim() === ";";
  }
  return { dirs, end, semi };
}

/** Where a header may go: after a leading #! line and the whole directive prologue. */
function headerSlot(code) {
  const start = code.startsWith("#!") ? (code.indexOf("\n") + 1 || code.length) : 0;
  const { dirs, end, semi } = directivePrologue(code, start);
  return dirs.length ? { at: end, semi } : { at: start, semi: true };
}

/** Offset in `code` to insert the header at: after a #! line and the directive prologue, else 0. */
export function bannerOffset(code) {
  return headerSlot(code).at;
}

/** Where and what to insert: the header, closing a last directive that has no ";". */
export function bannerInsert(code, banner) {
  const { at, semi } = headerSlot(code);
  return { at, text: semi ? banner : `;${banner}` };
}

/** `code` with `banner` inserted (for tests; the plugin edits the Source the same way). */
export function withBanner(code, banner) {
  const { at, text } = bannerInsert(code, banner);
  return code.slice(0, at) + text + code.slice(at);
}

/**
 * POSIX path from the folder of an emitted file up to the dashboard folder: only ".."
 * segments. Anything else (the dist folder's real path on another drive, or outside the
 * dashboard through a junction) would bake a build path in, so the build stops instead.
 */
export function upToDashboard(fileDir, dashboardDir, p = path) {
  const up = p.relative(fileDir, dashboardDir).split(p.sep).join("/");
  if (!/^\.\.(\/\.\.)*$/.test(up)) {
    throw new Error(`${NAME}: the server output ${fileDir} is not inside the dashboard folder ${dashboardDir} (its real path is elsewhere: another drive or a junction?); the build would not be relocatable`);
  }
  return up;
}

/** The code that replaces `import.meta.url` in a module at `rel` (POSIX, relative to the dashboard folder). */
export function runtimeUrlExpression(rel, edge = false) {
  if (edge) return JSON.stringify(EDGE_PLACEHOLDER + rel.replace(/^(\.\.\/)+/, ""));
  return `globalThis.__doddImportMetaUrl(${JSON.stringify(rel)})`;
}

/**
 * The module's path relative to the dashboard folder, POSIX, or null when the module is
 * outside the core (then webpack's own handling stays and the plugin warns).
 */
export function relativeModulePath(file, dashboardDir, coreRoot, p = path) {
  const fromCore = p.relative(coreRoot, file);
  if (!fromCore || fromCore.startsWith("..") || p.isAbsolute(fromCore)) return null;
  return p.relative(dashboardDir, file).split(p.sep).join("/");
}

/** realpath of the deepest existing ancestor, with the rest appended (the output folder may not exist yet). */
function realpathLoose(p) {
  const rest = [];
  for (let cur = path.resolve(p); ; cur = path.dirname(cur)) {
    try {
      return path.join(fs.realpathSync.native(cur), ...rest.reverse());
    } catch {
      if (path.dirname(cur) === cur) return path.resolve(p);
      rest.push(path.basename(cur));
    }
  }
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
    const { Compilation, WebpackError, dependencies, sources } = compiler.webpack;
    // Options plugins are applied before webpack's own ImportMetaPlugin, so this
    // expression hook runs first and its `true` stops the build-time literal.
    compiler.hooks.compilation.tap(NAME, (compilation, { normalModuleFactory }) => {
      const onParser = (parser) => {
        parser.hooks.expression.for("import.meta.url").tap(NAME, (expr) => {
          const module = parser.state.module;
          const file = module?.resourceResolveData?.path ?? module?.resource?.split("?")[0];
          if (!file) return undefined;
          const rel = relativeModulePath(file, this.dashboardDir, this.coreRoot);
          if (!rel) {
            module.addWarning(new WebpackError(`${NAME}: ${file} is not under the core folder ${this.coreRoot}; its import.meta.url keeps the build folder's path, so this build is not relocatable`));
            return undefined;
          }
          const dep = new dependencies.ConstDependency(runtimeUrlExpression(rel, this.edge), expr.range);
          dep.loc = expr.loc;
          module.addPresentationalDependency(dep);
          return true;
        });
      };
      for (const type of ["javascript/auto", "javascript/esm", "javascript/dynamic"]) {
        normalModuleFactory.hooks.parser.for(type).tap(NAME, onParser);
      }
      if (this.edge) return;
      // At OPTIMIZE_INLINE, after minification (OPTIMIZE_SIZE), so no minifier moves the header
      // in front of the directives again; only webpack chunk files, never Next's manifests.
      compilation.hooks.processAssets.tap({ name: NAME, stage: Compilation.PROCESS_ASSETS_STAGE_OPTIMIZE_INLINE }, () => {
        const outDir = realpathLoose(compilation.outputOptions.path);
        for (const chunk of compilation.chunks) {
          for (const file of chunk.files) {
            if (!file.endsWith(".js")) continue;
            const up = upToDashboard(path.dirname(path.join(outDir, file)), this.dashboardDir);
            compilation.updateAsset(file, (old) => {
              const out = new sources.ReplaceSource(old);
              const { at, text } = bannerInsert(String(old.source()), bannerFor(up));
              out.insert(at, text);
              return out;
            });
          }
        }
      });
    });
  }
}
