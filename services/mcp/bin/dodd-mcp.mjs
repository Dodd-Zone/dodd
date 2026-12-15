#!/usr/bin/env node
// Launcher for the Dodd MCP server. tsx is registered from here, resolved
// next to this file, so the server starts from any working directory (Claude
// Code runs it in whatever project the session is in).
//
//   claude mcp add --scope user dodd -e DODD_HOME=<workspace> -- node <core>/services/mcp/bin/dodd-mcp.mjs
import { register } from "tsx/esm/api";

register();
await import("../src/main.ts");
