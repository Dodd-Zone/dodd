// Run against a disposable workspace snapshot. Output contains counts only.
import { z } from "zod";
import fs from "node:fs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { readContent, rebuildContentIndex } from "@dodd/content-index";
import { registerContentTools } from "./content-tools.ts";

const [root, input] = process.argv.slice(2);
if (!root || !input) throw new Error("Pass a workspace snapshot and a JSON array of twenty search strings");
const query = z.string().trim().min(1).max(500);
const question = z.object({
  query,
  expectedPath: z.string().optional(),
  baseline: z.object({ calls: z.number().int().nonnegative(), chars: z.number().int().nonnegative() }).optional(),
});
const cases = z
  .array(z.union([query, question]))
  .length(20)
  .parse(JSON.parse(fs.readFileSync(input, "utf8")));
const server = new McpServer({ name: "measurement", version: "1" });
registerContentTools(server, root);
const client = new Client({ name: "measurement", version: "1" });
const [caller, responder] = InMemoryTransport.createLinkedPair();
try {
  await server.connect(responder);
  await client.connect(caller);
  const build = rebuildContentIndex(root);
  console.log(JSON.stringify({ buildMs: build.elapsedMs, documents: build.indexed }));
  for (const [i, entry] of cases.entries()) {
    const { query, expectedPath, baseline } = typeof entry === "string" ? question.parse({ query: entry }) : entry;
    const start = performance.now();
    const response = await client.callTool({ name: "content_search", arguments: { query } });
    const elapsedMs = Math.round(performance.now() - start);
    const first = (response.content as { type: string; text?: string }[])[0];
    if (response.isError || first.type !== "text") throw new Error("Search failed on case " + (i + 1));
    const result = JSON.parse(first.text as string);
    if (result.incomplete) throw new Error("Incomplete scan on case " + (i + 1));
    // Section 5 comparison: after discovery, open the first three matches in full.
    let fileChars = 0;
    const top = result.hits.slice(0, 3);
    for (const hit of top) fileChars += readContent(root, hit.path, 0, 1).totalChars;
    const chars = JSON.stringify(response).length;
    console.log(
      JSON.stringify({
        case: i + 1,
        calls: 1,
        baseline,
        expectedRank: expectedPath
          ? result.hits.findIndex((h: { path: string }) => h.path === expectedPath) + 1
          : undefined,
        chars,
        estimatedTokens: Math.ceil(chars / 4),
        elapsedMs,
        hits: result.hits.length,
        fullFileReads: top.length,
        fullFileChars: fileChars,
        fullFileTokens: Math.ceil(fileChars / 4),
      }),
    );
  }
} finally {
  await client.close();
  await server.close();
}
