// Claude caches ./plugins/dodd alone. Run the handler from the directory
// marketplace that owns this cache, where its packages and shims are installed.
// Never search the session's cwd or load code from workspace settings.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const handlers = new Set([
  "./hooks/lessons-hook.mjs", "./hooks/checkpoint-hook.mjs", "./hooks/git-guard.mjs",
  "./hooks/model-advisor.mjs", "./hooks/verify-hook.mjs",
]);
const json = (file) => JSON.parse(fs.readFileSync(file, "utf8"));

function pluginSource(root) {
  // Keep the spelling Claude invoked, including profile links and core junctions.
  let core = path.resolve(root, "../..");
  if (root !== path.join(core, "plugins", "dodd")) {
    // <profile>/plugins/cache/dodd/dodd/<version>
    const plugins = path.resolve(root, "../../../..");
    if (root !== path.join(plugins, "cache", "dodd", "dodd", path.basename(root))) return;
    const source = json(path.join(plugins, "known_marketplaces.json")).dodd?.source;
    if (source?.source !== "directory" || !path.isAbsolute(source.path)) return;
    core = source.path;
  }
  const market = json(path.join(core, ".claude-plugin", "marketplace.json"));
  if (market.name === "dodd" && market.plugins.some(p => p.name === "dodd" && p.source === "./plugins/dodd")) {
    return path.join(core, "plugins", "dodd");
  }
}

const handler = process.argv[2];
// The Bash/PowerShell PreToolUse handler also carries the git guard. If its module graph
// fails to load (a lessons module), the guard alone still runs, as it did as its own handler.
const carriesGitGuard = handler === "./hooks/lessons-hook.mjs" && process.argv[3] === "tool" && process.argv[4] !== "--guards-only";
let source;
try {
  source = pluginSource(path.dirname(path.resolve(process.argv[1])));
  if (source && handlers.has(handler)) {
    const file = path.join(source, handler);
    // Preserve the original main-module checks, mode arguments and stdin.
    process.argv.splice(1, 2, file);
    await import(pathToFileURL(file).href);
  }
} catch {
  // Missing registration, unavailable core or broken dependencies: fail open.
  process.exitCode = 0;
  if (source && carriesGitGuard) {
    try {
      const guard = path.join(source, "hooks", "git-guard.mjs");
      process.argv[1] = guard; // its main-module check
      await import(pathToFileURL(guard).href);
    } catch {
      /* the guard itself cannot load either: fail open */
    }
  }
}
