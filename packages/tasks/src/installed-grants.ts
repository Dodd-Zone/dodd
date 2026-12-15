import { randomUUID } from "node:crypto";
import { isValidPackId } from "@dodd/core-lib/pack-host";
import { TOOL_NAME_PATTERN } from "@dodd/core-lib/pack-tools";
import { PROJECT_KEY } from "@dodd/core-lib/project-identity";
import { z } from "zod";
import { type InstalledTaskGrant } from "./installed-actions.ts";
import { openPrivateJsonStore, PrivateStoreError, revisionOf } from "./private-store.ts";

const FILE = "pack-grants.json";
const LIMIT = 256 * 1024;
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const subject = {
  packId: z.string().refine(isValidPackId),
  version: z.string().max(64).regex(/^\d+\.\d+\.\d+$/),
  artifact: z.object({
    algorithm: z.literal("sha256"),
    digest,
    bytes: z.number().int().safe().positive(),
  }).strict(),
};
const grantSchema = z.object({
  ...subject,
  action: z.literal("task.get"),
  projects: z.array(z.string().regex(PROJECT_KEY)).min(1).max(100)
    .refine((keys) => new Set(keys).size === keys.length),
}).strict();
/** Owner decision Q36: each pack MCP tool is exposed only by its own grant, bound like task.get. */
const toolGrantSchema = z.object({ ...subject, tool: z.string().regex(TOOL_NAME_PATTERN) }).strict();
const documentSchema = z.object({
  version: z.literal(1),
  workspace: digest,
  changeId: z.string().uuid(),
  grants: z.array(grantSchema).max(256)
    .refine((grants) => new Set(grants.map((grant) => grant.packId)).size === grants.length),
  // Read entry by entry (toolEntries), so a bad tool grant voids only itself, never task.get.
  tools: z.unknown().optional(),
}).strict();
type GrantDocument = z.infer<typeof documentSchema>;
type Entry = z.infer<typeof grantSchema>;
type ToolEntry = z.infer<typeof toolGrantSchema>;

export type InstalledToolGrant = ToolEntry & { workspace: string };
type Snapshot = { revision: string | null; grants: InstalledTaskGrant[] };
type Decoded = Snapshot & { tools: InstalledToolGrant[] };
type ToolSnapshot = { revision: string | null; tools: InstalledToolGrant[] };
type Change = { packId: string; grant: InstalledTaskGrant | null; ifRevision: string | null };
type ToolChange = { packId: string; tool: string; grant: InstalledToolGrant | null; ifRevision: string | null };

export class InstalledGrantStoreError extends Error {
  constructor(readonly code: "invalid" | "conflict" | "busy") {
    super(code);
  }
}

const strip = <T extends { workspace: string }>({ workspace: _, ...fields }: T) => fields;
const byPack = (a: { packId: string }, b: { packId: string }) => a.packId < b.packId ? -1 : a.packId > b.packId ? 1 : 0;
const byTool = (a: ToolEntry, b: ToolEntry) => byPack(a, b) || (a.tool < b.tool ? -1 : a.tool > b.tool ? 1 : 0);

const MAX_TOOL_GRANTS = 256;

/**
 * The valid tool grants of a document. Each entry is checked on its own: an invalid one grants
 * nothing, every entry of a repeated pack/tool pair is dropped, and more than MAX_TOOL_GRANTS
 * entries void them all. task.get grants are unaffected. The next write keeps only valid entries.
 */
function toolEntries(raw: unknown): ToolEntry[] {
  // Not a list at all (an object, null): no tool grants, and task.get still stands.
  if (!Array.isArray(raw) || !raw.length || raw.length > MAX_TOOL_GRANTS) return [];
  const valid = raw.flatMap((entry) => {
    const r = toolGrantSchema.safeParse(entry);
    return r.success ? [r.data] : [];
  });
  const count = new Map<string, number>();
  for (const t of valid) count.set(`${t.packId}/${t.tool}`, (count.get(`${t.packId}/${t.tool}`) ?? 0) + 1);
  return valid.filter((t) => count.get(`${t.packId}/${t.tool}`) === 1);
}

function decode(bytes: Buffer | null, key: string | null): Decoded {
  if (!bytes) return { revision: null, grants: [], tools: [] };
  const doc = documentSchema.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
  if (doc.workspace !== key) throw new InstalledGrantStoreError("invalid");
  return {
    revision: revisionOf(bytes),
    grants: doc.grants.map((grant) => ({ ...grant, workspace: doc.workspace })),
    tools: toolEntries(doc.tools).map((tool) => ({ ...tool, workspace: doc.workspace })),
  };
}

/** Private host storage only. The A1 handle still resolves and checks the current pack. */
export function openInstalledTaskGrantStore(workspaceRoot: string) {
  const store = openPrivateJsonStore(workspaceRoot, FILE, LIMIT);
  function read(): Decoded {
    try {
      const { key, bytes } = store.read();
      return decode(bytes, key);
    } catch { throw new InstalledGrantStoreError("invalid"); }
  }
  const snapshot = (): Snapshot => { const { revision, grants } = read(); return { revision, grants }; };
  const toolSnapshot = (): ToolSnapshot => { const { revision, tools } = read(); return { revision, tools }; };

  /**
   * Apply one revision-checked change under the workspace lock. `change` gets the stored entries
   * and returns the next ones, or null when nothing changes. An absent file with nothing to add
   * stays absent.
   */
  function commit<R>(packId: string, ifRevision: string | null, prepare: (key: string) => R | null,
    change: (replacement: R | null, grants: Entry[], tools: ToolEntry[]) => { grants: Entry[]; tools: ToolEntry[] } | null): Decoded {
    if (!isValidPackId(packId)) throw new InstalledGrantStoreError("invalid");
    try {
      const out = store.commit(ifRevision, prepare, (replacement, bytes, key) => {
        const current = decode(bytes, key);
        const next = change(replacement, current.grants.map((g) => grantSchema.parse(strip(g))), current.tools.map((t) => toolGrantSchema.parse(strip(t))));
        if (!next) return null;
        next.grants.sort(byPack);
        next.tools.sort(byTool);
        if (next.tools.length > MAX_TOOL_GRANTS) throw new InstalledGrantStoreError("invalid");
        const doc: GrantDocument = documentSchema.parse({
          version: 1, workspace: key, changeId: randomUUID(), grants: next.grants, ...(next.tools.length ? { tools: next.tools } : {}),
        });
        return `${JSON.stringify(doc)}\n`;
      }, (replacement) => replacement === null, (bytes, key) => { decode(bytes, key); });
      return decode(out.bytes, out.key);
    } catch (error) {
      if (error instanceof PrivateStoreError) throw new InstalledGrantStoreError(error.code);
      if (error instanceof InstalledGrantStoreError) throw error;
      throw new InstalledGrantStoreError("invalid");
    }
  }

  /** A new grant must name this store's workspace and the pack being changed. */
  function bound<T extends { workspace: string; packId: string }>(grant: T, packId: string, key: string) {
    if (grant.workspace !== key || grant.packId !== packId) throw new InstalledGrantStoreError("invalid");
    return strip(grant);
  }

  return Object.freeze({
    snapshot,
    toolSnapshot,
    /** Both kinds of grant from one read (one Git ignore check), for a caller resolving many at once. */
    all: read,
    readGrant(packId: string): InstalledTaskGrant | null {
      try { return snapshot().grants.find((grant) => grant.packId === packId) ?? null; }
      catch { return null; }
    },
    /** One pack MCP tool's own exposure grant, or null. */
    readToolGrant(packId: string, tool: string): InstalledToolGrant | null {
      try { return toolSnapshot().tools.find((t) => t.packId === packId && t.tool === tool) ?? null; }
      catch { return null; }
    },
    /** Replace or revoke one pack's task.get grant using a host-reviewed revision. */
    write({ packId, grant, ifRevision }: Change): Snapshot {
      const { revision, grants } = commit(packId, ifRevision, (key) => {
        if (!grant) return null;
        const entry = grantSchema.parse(bound(grant, packId, key));
        entry.projects.sort();
        return entry;
      }, (replacement, grants, tools) => {
        const prior = grants.find((entry) => entry.packId === packId);
        if ((!replacement && !prior) || (prior && JSON.stringify(prior) === JSON.stringify(replacement))) return null;
        return { grants: [...grants.filter((entry) => entry.packId !== packId), ...(replacement ? [replacement] : [])], tools };
      });
      return { revision, grants };
    },
    /**
     * Grant or revoke one pack MCP tool using a host-reviewed revision. It checks the grant's shape
     * and binding only, not that the pack declares the tool: the caller (dodd pack-grant) does.
     */
    writeToolGrant({ packId, tool, grant, ifRevision }: ToolChange): ToolSnapshot {
      const { revision, tools } = commit(packId, ifRevision, (key) => {
        if (!grant) return null;
        const entry = toolGrantSchema.parse(bound(grant, packId, key));
        if (entry.tool !== tool) throw new Error("tool mismatch");
        return entry;
      }, (replacement, grants, tools) => {
        const same = (t: ToolEntry) => t.packId === packId && t.tool === tool;
        const prior = tools.find(same);
        if ((!replacement && !prior) || (prior && JSON.stringify(prior) === JSON.stringify(replacement))) return null;
        return { grants, tools: [...tools.filter((t) => !same(t)), ...(replacement ? [replacement] : [])] };
      });
      return { revision, tools };
    },
  });
}
