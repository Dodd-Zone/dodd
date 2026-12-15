import type { Reason } from "./pack-host.mjs";

export const TOOL_DESCRIPTOR_SCHEMA: "dodd.tool/1";
export const TOOL_NAME_PATTERN: RegExp;
export const MAX_TOOL_DESCRIPTOR_BYTES: number;
export const MAX_TOOLS_PER_PACK: number;
export const GRANTABLE_TOOL_ACTIONS: readonly string[];
export const RESERVED_TOOL_NAMES: readonly string[];
export const RESERVED_TOOL_PREFIXES: readonly string[];
export const DEFAULT_TOOL_TIMEOUT_MS: number;
export const MAX_TOOL_TIMEOUT_MS: number;

export type ToolPropertySchema =
  | { type: "string"; description?: string; enum?: string[]; minLength?: number; maxLength?: number }
  | { type: "integer" | "number"; description?: string; minimum?: number; maximum?: number }
  | { type: "boolean"; description?: string }
  | { type: "array"; description?: string; items: ToolPropertySchema; minItems?: number; maxItems?: number };

export interface ToolInputSchema {
  type: "object";
  properties?: Record<string, ToolPropertySchema>;
  required?: string[];
  additionalProperties: false;
}

export interface ToolDescriptor {
  schema: "dodd.tool/1";
  name: string;
  title?: string;
  description: string;
  inputSchema: ToolInputSchema;
  /** Host actions the handler needs (may be empty); the tool itself is exposed only by its own grant. */
  grants: string[];
  /** Pack-relative handler path. */
  handler: string;
  timeoutMs: number;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint?: boolean };
}

export interface DescriptorProblem {
  path: string;
  code: string;
  message: string;
}

export function parseToolDescriptor(input: string | Uint8Array | unknown):
  | { ok: true; descriptor: ToolDescriptor; errors: [] }
  | { ok: false; descriptor?: undefined; errors: DescriptorProblem[] };

export function checkToolInputSchema(schema: unknown): string[];
export function validateToolArguments(inputSchema: ToolInputSchema, args: unknown): { ok: boolean; errors: { path: string; message: string }[] };

export interface PackTool {
  /** The MCP tool name from the descriptor; null when the descriptor cannot be read. */
  name: string | null;
  contribution: string;
  pack: string;
  version: string;
  packDir: string;
  entry: string | null;
  handlerFile: string | null;
  descriptor: ToolDescriptor | null;
  state: "active" | "off";
  reason: Reason | null;
  /** With identity: the pack's installed artifact identity (null when it cannot be computed). */
  artifact?: { algorithm: "sha256"; digest: string; bytes: number } | null;
}

export function listPackTools(opts: {
  workspaceRoot: string;
  coreRoot?: string | null;
  coreVersion?: string | null;
  moduleRoots?: string[] | null;
  /** Names the core server registers. */
  reserved?: Iterable<string>;
  /** Attach each active tool's pack identity. */
  identity?: boolean;
  /** With identity: only for the tool of this name. */
  only?: string | null;
}): { tools: PackTool[]; errors: { job: string; configPath: string; message: string }[] };
