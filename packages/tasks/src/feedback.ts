// Feedback reports, kept in the workspace (docs/dashboard.md, "Feedback"). One folder for each report,
// .dodd/feedback/<id>/, with report.json and the picture beside it. Nothing is sent anywhere. The technical
// details are kept as the user left them, in that one file: never log them or put them in an error text.

import { createHash, randomBytes } from "node:crypto";
import { existsSync, lstatSync, mkdirSync,readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { writeFileAtomic } from "@dodd/core-lib/fs-atomic";
import { StoreBusyError, withStoreWrite } from "./write-lock.ts";

export const FEEDBACK_KINDS = ["looks-wrong", "doesnt-work", "confusing", "missing", "idea"] as const;
/** Lengths in characters, the picture in bytes, `waiting` in reports of agents. */
export const FEEDBACK_LIMITS = { text: 5000, details: 50_000, page: 100, record: 500, image: 5 * 1024 * 1024, waiting: 20 } as const;
const IMAGE_EXT = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" } as const;
export type FeedbackImageType = keyof typeof IMAGE_EXT;
const ID = /^F-[0-9a-f]{12}$/;

const textOrNull = z.string().nullable();
/** Loose: a later Dodd may add fields, and a rewrite keeps them. */
const ReportSchema = z.looseObject({
  schema: z.literal(1),
  id: z.string().regex(ID),
  at: z.string(),
  kind: z.enum(FEEDBACK_KINDS),
  happened: z.string(),
  expected: textOrNull,
  by: z.object({ who: z.enum(["me", "agent"]), label: textOrNull, session: textOrNull }),
  /** An agent's report waits for the owner; the owner's own is kept at once. */
  state: z.enum(["waiting", "kept"]),
  /** When the owner kept an agent's report. */
  keptAt: textOrNull,
  delivery: z.looseObject({ state: z.enum(["kept", "sent", "failed"]) }),
  page: textOrNull,
  record: textOrNull,
  details: textOrNull,
  image: z.object({ type: z.enum(["image/png", "image/jpeg", "image/webp"]), bytes: z.number() }).nullable(),
  task: textOrNull,
});
export type FeedbackReport = z.infer<typeof ReportSchema>;
export type FeedbackFields = Pick<FeedbackReport, "kind" | "happened" | "expected" | "page" | "record" | "details">;
export interface FeedbackImage { type: FeedbackImageType; data: Uint8Array }
export interface FeedbackUnread { source: string; reason: string }

export class FeedbackError extends Error {
  /** invalid: the request; full: too many wait; changed, decided: not as it was shown; unavailable: the disk. */
  constructor(readonly code: "invalid" | "full" | "changed" | "decided" | "unavailable", message: string, readonly at: string | null = null) {
    super(message);
    this.name = "FeedbackError";
  }
}
const invalid = (message: string) => new FeedbackError("invalid", message);

/** An address of the dashboard: a path, never another site's ("//host", "/\host", a scheme). */
const isDashboardAddress = (s: string) => /^\/(?!\/)[^\s\\\x00-\x1f\x7f]*$/.test(s);

/** A new report's fields, or why they are refused. The texts are kept exactly as given. */
export function parseNewFeedback(input: Record<string, unknown>): FeedbackFields {
  const optional = (name: string, label: string, max: number): string | null => {
    const v = input[name];
    if (v === undefined || v === null || v === "") return null;
    if (typeof v !== "string") throw invalid(`${label} must be text.`);
    if (v.length > max) throw invalid(`${label} is longer than ${max} characters.`);
    return v;
  };
  const kind = FEEDBACK_KINDS.find((k) => k === input.kind);
  if (!kind) throw invalid(`The kind is one of: ${FEEDBACK_KINDS.join(", ")}.`);
  const happened = optional("happened", "What happened", FEEDBACK_LIMITS.text);
  if (!happened?.trim()) throw invalid("Write what happened.");
  const expected = optional("expected", "What you expected", FEEDBACK_LIMITS.text);
  const record = optional("record", "The record", FEEDBACK_LIMITS.record);
  if (record !== null && !isDashboardAddress(record)) throw invalid("The record must be an address of the dashboard, like /tasks?task=T-0001.");
  return {
    kind,
    happened,
    expected: expected?.trim() ? expected : null,
    page: optional("page", "The page", FEEDBACK_LIMITS.page),
    record,
    details: optional("details", "Technical details", FEEDBACK_LIMITS.details),
  };
}

const folder = (stateDir: string) => join(stateDir, "feedback");
const codeOf = (e: unknown) => (e as NodeJS.ErrnoException).code ?? "";

function readReport(root: string, id: string): FeedbackReport {
  const file = join(root, id, "report.json");
  if (!lstatSync(join(root, id)).isDirectory() || !lstatSync(file).isFile()) throw new SyntaxError("not a report");
  const report = ReportSchema.parse(JSON.parse(readFileSync(file, "utf8")));
  if (report.id !== id) throw new SyntaxError("not a report");
  return report;
}
/** Why a report can't be read. Never the parser's own words: they quote the file. */
const unreadable = (e: unknown) => (codeOf(e) ? "it can't be read" : "it is damaged or from a newer Dodd");

/** Every report, newest first. A damaged one is named and hides no other. */
export function readFeedback(stateDir: string): { reports: FeedbackReport[]; unread: FeedbackUnread[] } {
  const root = folder(stateDir);
  const reports: FeedbackReport[] = [], unread: FeedbackUnread[] = [];
  let names: string[] = [];
  try {
    names = readdirSync(root);
  } catch (e) {
    if (codeOf(e) !== "ENOENT") unread.push({ source: "feedback", reason: "the folder can't be read" });
  }
  for (const id of names.filter((n) => ID.test(n))) {
    try {
      reports.push(readReport(root, id));
    } catch (e) {
      // Rejected while the list was read: not there is not damaged.
      if (existsSync(join(root, id))) unread.push({ source: `feedback/${id}`, reason: unreadable(e) });
    }
  }
  reports.sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id));
  return { reports, unread };
}

/** One report, or null when there is none. */
export function getFeedback(stateDir: string, id: string): FeedbackReport | null {
  if (!ID.test(id)) return null;
  try {
    return readReport(folder(stateDir), id);
  } catch (e) {
    if (codeOf(e) === "ENOENT") return null;
    throw new FeedbackError("unavailable", `The report ${id} can't be read: ${unreadable(e)}.`);
  }
}

/** The bytes of a report's picture, or null. */
export function readFeedbackImage(stateDir: string, id: string): Buffer | null {
  const image = getFeedback(stateDir, id)?.image;
  if (!image) return null;
  try {
    const file = join(folder(stateDir), id, `image.${IMAGE_EXT[image.type]}`);
    const stat = lstatSync(file);
    return stat.isFile() && stat.size <= FEEDBACK_LIMITS.image ? readFileSync(file) : null;
  } catch {
    return null;
  }
}

/** What Keep and Reject are bound to: everything the owner is shown of a report. */
export const feedbackDigest = (r: FeedbackReport) =>
  createHash("sha256").update(JSON.stringify([r.id, r.at, r.kind, r.happened, r.expected, r.by, r.page, r.record, r.details, r.image])).digest("hex");

/** Windows holds a folder for a moment while it scans what was just written into it. */
function move(from: string, to: string): void {
  for (let attempt = 0; ; attempt++) {
    try {
      return renameSync(from, to);
    } catch (e) {
      if (!["EPERM", "EBUSY", "EACCES"].includes(codeOf(e)) || attempt >= 8) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25 * (attempt + 1));
    }
  }
}

const remove = (target: string) => rmSync(target, { recursive: true, force: true, maxRetries: 3 });

/** One write at a time over all processes. A failure of the disk says its code only: its message names paths. */
function write<T>(stateDir: string, what: string, operation: (root: string) => T): T {
  try {
    return withStoreWrite(stateDir, "feedback", () => {
      const root = folder(stateDir);
      mkdirSync(root, { recursive: true });
      // Under the lock no write is under way, so these are left from one that was stopped.
      for (const name of readdirSync(root)) if (name.startsWith(".tmp-")) remove(join(root, name));
      return operation(root);
    });
  } catch (e) {
    if (e instanceof FeedbackError || e instanceof StoreBusyError) throw e;
    throw new FeedbackError("unavailable", `${what} (${codeOf(e) || "the workspace can't be written"}). Nothing was changed.`);
  }
}

/** Keeps a new report, whole or not at all: it is written aside and then moved into place. */
export function addFeedback(stateDir: string, fields: FeedbackFields, by: FeedbackReport["by"], image: FeedbackImage | null = null, now = new Date()): FeedbackReport {
  if (image && image.data.length > FEEDBACK_LIMITS.image) throw invalid("The picture is larger than 5 MB.");
  return write(stateDir, "The report couldn't be saved", (root) => {
    if (by.who === "agent" && readFeedback(stateDir).reports.filter((r) => r.state === "waiting").length >= FEEDBACK_LIMITS.waiting) {
      throw new FeedbackError("full", `${FEEDBACK_LIMITS.waiting} reports already wait for the owner. Add more after some are decided.`);
    }
    const id = `F-${randomBytes(6).toString("hex")}`;
    const report: FeedbackReport = {
      schema: 1, id, at: now.toISOString(), kind: fields.kind, happened: fields.happened, expected: fields.expected, by,
      state: by.who === "agent" ? "waiting" : "kept", keptAt: null, delivery: { state: "kept" },
      page: fields.page, record: fields.record, details: fields.details,
      image: image ? { type: image.type, bytes: image.data.length } : null, task: null,
    };
    const aside = join(root, `.tmp-${id}`);
    try {
      mkdirSync(aside);
      if (image) writeFileAtomic(join(aside, `image.${IMAGE_EXT[image.type]}`), image.data);
      writeFileAtomic(join(aside, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
      move(aside, join(root, id));
    } finally {
      remove(aside);
    }
    return report;
  });
}

/** Keep or reject a waiting report of an agent, as it was shown. Reject deletes it for good: null. */
export function decideFeedback(stateDir: string, id: string, action: "keep" | "reject", expected: string, now = new Date()): FeedbackReport | null {
  return write(stateDir, "The decision couldn't be saved", (root) => {
    const report = getFeedback(stateDir, id);
    if (!report) throw new FeedbackError("changed", "This report isn't there any more. Nothing was done.");
    if (report.by.who !== "agent" && action === "reject") throw invalid("Your own report can't be rejected.");
    if (report.state !== "waiting") throw new FeedbackError("decided", "This report was already kept. Nothing was done.", report.keptAt);
    if (feedbackDigest(report) !== expected) throw new FeedbackError("changed", "This report changed since it was shown. Look at it again; nothing was done.");
    if (action === "reject") {
      const aside = join(root, `.tmp-${id}`);
      move(join(root, id), aside);
      remove(aside);
      return null;
    }
    const kept: FeedbackReport = { ...report, state: "kept", keptAt: now.toISOString() };
    const dir = join(root, id);
    try {
      writeFileAtomic(join(dir, "report.json"), `${JSON.stringify(kept, null, 2)}\n`);
    } finally {
      // A write that failed half way must not leave a second copy of the details.
      for (const name of readdirSync(dir)) if (name.endsWith(".tmp")) remove(join(dir, name));
    }
    return kept;
  });
}

export interface FeedbackQuery { kind?: FeedbackReport["kind"]; who?: "me" | "agent"; status?: "waiting" | "kept"; q?: string }

export function filterFeedback(reports: FeedbackReport[], query: FeedbackQuery): FeedbackReport[] {
  const needle = query.q?.trim().toLowerCase();
  return reports.filter((r) =>
    (!query.kind || r.kind === query.kind)
    && (!query.who || r.by.who === query.who)
    && (!query.status || r.state === query.status)
    && (!needle || [r.happened, r.expected, r.page].join("\n").toLowerCase().includes(needle)));
}

/** The list route's query, or why it is refused. */
export function parseFeedbackQuery(params: URLSearchParams): { query: FeedbackQuery } | { error: string } {
  const allowed = { kind: FEEDBACK_KINDS as readonly string[], who: ["me", "agent"], status: ["waiting", "kept"] };
  const query: Record<string, string> = {};
  for (const [name, values] of Object.entries(allowed)) {
    const v = params.get(name);
    if (!v) continue;
    if (!values.includes(v)) return { error: `${name} is one of: ${values.join(", ")}` };
    query[name] = v;
  }
  const q = params.get("q");
  if (q) query.q = q.slice(0, 200);
  return { query };
}
