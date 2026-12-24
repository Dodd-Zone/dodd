import { z } from "zod";
import { DASHBOARD_ICONS } from "@dodd/core-lib/dashboard-table";

const safeHref = z.string().refine(href => /^(https?:\/\/|\/(?!\/))/.test(href) && !/[\s\\\u0000-\u001f\u007f]/.test(href), "Unsafe table link");

const cell = z.object({
  text: z.string(), kind: z.enum(["text", "link", "chip", "age"]).optional(),
  href: safeHref.optional(),
  tone: z.enum(["ok", "warn", "danger", "running"]).optional(), quiet: z.boolean().optional(),
  icon: z.enum(DASHBOARD_ICONS).optional(),
  /** The cell's tooltip, for a value the cell shortens (a whole path behind its last folders). */
  title: z.string().max(500).optional(),
}).strict();

/** Size caps for a row's detail: an inspector is a reading surface, not a log viewer. */
export const DETAIL_LIMITS = {
  title: 200, meta: 300, facts: 24, factLabel: 60, factCells: 8, cellText: 500,
  blocks: 8, heading: 80, blockText: 4000, commands: 3, commandLabel: 80, commandText: 500, note: 600,
} as const;
const L = DETAIL_LIMITS;

// A command is one line of printable text: it is shown and copied, never run. C0 and C1
// controls and bidi overrides or isolates (which can make the copied text differ from
// what is shown) are refused.
const commandText = z.string().min(1).max(L.commandText).refine(text => !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(text), "A command is one line without control or bidi-override characters");

/** A row's detail, drawn by the host's Inspector (DashboardDetail in @dodd/core-lib/dashboard-table). */
export const dashboardDetailSchema = z.object({
  title: z.string().min(1).max(L.title),
  meta: z.string().max(L.meta).optional(),
  facts: z.array(z.object({
    label: z.string().min(1).max(L.factLabel),
    cells: z.array(cell.extend({ text: z.string().max(L.cellText) })).min(1).max(L.factCells),
  }).strict()).max(L.facts).optional(),
  blocks: z.array(z.object({
    heading: z.string().min(1).max(L.heading), text: z.string().max(L.blockText), mono: z.boolean().optional(),
  }).strict()).max(L.blocks).optional(),
  commands: z.array(z.object({ label: z.string().min(1).max(L.commandLabel), text: commandText }).strict()).max(L.commands).optional(),
  note: z.string().max(L.note).optional(),
}).strict();

/** Only shared components cross the server/client boundary, never code or raw HTML. */
export const dashboardTableSchema = z.object({
  version: z.literal(1),
  columns: z.array(z.object({
    header: z.string(), fill: z.boolean().optional(), mono: z.boolean().optional(),
    numeric: z.boolean().optional(), dim: z.boolean().optional(), optional: z.boolean().optional(),
    hideWhenConstant: z.boolean().optional(),
  }).strict()).min(1).max(32),
  filters: z.array(z.object({ id: z.string(), label: z.string() }).strict()).min(1).max(32),
  empty: z.string(),
  order: z.literal("source").optional(),
  note: z.string().optional(),
  items: z.record(z.string(), z.object({
    group: z.string(), sort: z.string(), filters: z.array(z.string()), cells: z.array(z.array(cell)),
    detail: dashboardDetailSchema.optional(),
  }).strict()),
}).strict().superRefine((table, ctx) => {
  const ids = new Set(table.filters.map(filter => filter.id));
  if (ids.size !== table.filters.length || !ids.has("")) ctx.addIssue({ code: "custom", message: "Filters need unique IDs and an All filter" });
  for (const item of Object.values(table.items)) {
    if (item.cells.length !== table.columns.length || item.filters.some(id => !ids.has(id)) || !item.filters.includes("")) {
      ctx.addIssue({ code: "custom", message: "Invalid table row cells or filters" });
    }
  }
});

/** Task chips a provider returns: up to TASK_CHIPS_MAX per task id. */
export const TASK_CHIPS_MAX = 3;
export const taskChipSchema = z.object({
  label: z.string().min(1).max(40),
  tone: z.enum(["ok", "warn", "danger", "running"]).optional(),
  icon: z.enum(DASHBOARD_ICONS).optional(),
  title: z.string().max(300).optional(),
}).strict();

const ISSUES_SHOWN = 3;

/** A provider's mistakes as one sentence for the owner ("Dashboard table is invalid: Filters need unique IDs and an All filter."), not the schema's raw JSON. At most three are named; the paths are kept so the provider's author can find them. */
export function describeIssues(subject: string, error: z.ZodError): string {
  const unique = [...new Set(error.issues.map(issue => {
    const where = issue.path.join(".");
    const message = issue.message.trim().replace(/[.\s]+$/, "");
    return where ? `${message} (at ${where})` : message;
  }))];
  const shown = unique.slice(0, ISSUES_SHOWN).join("; ");
  const more = unique.length > ISSUES_SHOWN ? `; and ${unique.length - ISSUES_SHOWN} more` : "";
  return `${subject} is invalid: ${shown}${more}.`;
}

/** Parse a provider's table; a failure is an Error whose message reads as a sentence (describeIssues). */
export function parseDashboardTable(table: unknown): z.infer<typeof dashboardTableSchema> {
  const result = dashboardTableSchema.safeParse(table);
  if (!result.success) throw new Error(describeIssues("Dashboard table", result.error));
  return result.data;
}

/** Parse one task chip; same sentence form as parseDashboardTable. */
export function parseTaskChip(chip: unknown): z.infer<typeof taskChipSchema> {
  const result = taskChipSchema.safeParse(chip);
  if (!result.success) throw new Error(describeIssues("Task chip", result.error));
  return result.data;
}
