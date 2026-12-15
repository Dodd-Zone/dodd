#!/usr/bin/env node
// The launcher's name before the Dodd rename (core 0.2.0). MCP registrations made
// before it point here; the rename migration re-registers them with dodd-mcp.mjs.
// Remove in 0.5.0.
await import("./dodd-mcp.mjs");
