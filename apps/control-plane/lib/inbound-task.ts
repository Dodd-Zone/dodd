// The task made from an Inbound item ("Promote to task"): the mark that ties the two, and what of the item's text
// goes into the task. The item's text is text of others: it becomes a title and a quote, never anything else.
// Pure. Selftest: scripts/inbound-promote.selftest.ts.

import { createHash } from "node:crypto";

import { inboundDecisionId } from "@dodd/core-lib/inbound-contract";

/** What a row of the Inbound read says about its task. `key` is null for a task in no registered project. */
export interface InboundTask {
  id: string;
  key: string | null;
  title: string;
  status: string;
  href: string;
}

const TITLE_MAX = 200; // the task store's limit
const SOURCE_MAX = 200; // the same, for a task's `source`
const TEXT_MAX = 2000;
const LINK_MAX = 200;
const ADDRESS_MAX = 2000; // a longer one is left out: the notes must stay editable

/** A task's `source` for one item: "inbound:<source>:<key>". A key that a task file can't hold as it is (too long,
 *  blank ends, characters YAML reads as line breaks) is named by its digest; a source id has no "#". */
export function taskSourceOf(source: string, key: string): string {
  const plain = inboundDecisionId(source, key);
  if (plain.length <= SOURCE_MAX && plain === plain.trim() && !/[\u0080-\u009f\u2028\u2029\ufeff\p{Surrogate}]/u.test(plain)) return plain;
  return `inbound:${source}#${createHash("sha256").update(Buffer.from(key, "utf16le")).digest("hex")}`;
}

/** Without the characters nobody sees: a reader of the notes would get words the owner can't. The two joiners and
 *  the emoji selector stay, real words and emoji need them. */
const whole = (s: string) => s.replace(/\p{Surrogate}/gu, "\ufffd").replace(/(?![\u200c\u200d\ufe0f])\p{Default_Ignorable_Code_Point}/gu, "");

/** At most `max` characters, never half of a surrogate pair. */
function cut(s: string, max: number): string {
  if (s.length <= max) return s;
  return `${s.slice(0, max - 1).replace(/[\ud800-\udbff]$/, "")}…`;
}

/** One line without control characters, at most `max`; "" for anything that is no text. */
export function oneLine(value: unknown, max = TITLE_MAX): string {
  if (typeof value !== "string") return "";
  const line = whole(value).replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, " ").trim();
  return /^[\s\u200c\u200d\ufe0f]*$/.test(line) ? "" : cut(line, max);
}

/** The item's address, when it is http or https and carries no sign-in. */
export function itemAddress(url: unknown): string | undefined {
  if (typeof url !== "string") return undefined;
  try {
    const u = new URL(url.trim());
    if ((u.protocol !== "http:" && u.protocol !== "https:") || u.username || u.password) return undefined;
    return u.href;
  } catch {
    return undefined;
  }
}

const fields = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

/** The item's own words: its title, and the first body text a source gives beside it. */
export function itemText(row: unknown): string {
  const r = fields(row), meta = fields(r.meta), raw = fields(r.raw);
  const body = [r.text, r.body, r.snippet, meta.text, meta.body, meta.snippet, meta.description, raw.body]
    .find((v): v is string => typeof v === "string" && v.trim() !== "");
  return [r.title, body === r.title ? undefined : body].filter((v): v is string => typeof v === "string" && v !== "").join("\n\n");
}

/** The words as a quoted code block, so that nothing in them reads as HTML, a heading, a rule, a checklist or a
 *  link. The task's page draws notes without knowing "~~~" or ">", but acts on three backticks and on
 *  "<pasted_content" anywhere, and the link scan of the Library reads code too: those, "[[" and "](" are opened up. */
function quote(text: string): string {
  const clean = cut(
    whole(text).replace(/\r\n?|[\u0085\u2028\u2029\v\f]/g, "\n").replace(/[^\P{Cc}\n\t]/gu, "")
      .replace(/\[(?=\[)/g, "[ ").replace(/\](?=\()/g, "] ")
      .replace(/`{3,}/g, (run) => [...run].join(" ")).replace(/<(?=\/?pasted_content)/gi, "< ").trim(),
    TEXT_MAX,
  );
  // The fence is longer than any run of "~" inside, so the text can't close it.
  const fence = "~".repeat(Math.max(3, ...(clean.match(/~+/g) ?? []).map((run) => run.length + 1)));
  return [`${fence}text`, ...clean.split("\n"), fence].map((line) => `> ${line}`.trimEnd()).join("\n");
}

/** The new task's fields and notes, made from the item. `project` is added by the caller. */
export function taskFromItem(item: { source: string; key: string; label: string; row: unknown; title?: string }) {
  const row = fields(item.row);
  const label = oneLine(item.label, 80).replace(/[[\]]/g, "") || item.source;
  const address = itemAddress(row.url);
  const linked = address && address.length <= LINK_MAX ? address : undefined;
  // Too long for `links`: kept in the notes, so the way back isn't lost. Brackets and backticks would make it markup.
  const kept = address && !linked
    ? address.length > ADDRESS_MAX
      ? "The item's address was too long to keep."
      : `Address: <${address.replace(/[[\]()`]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}>`
    : undefined;
  const notes = [
    `Made from an Inbound item of ${label}. Below is the item's own text: it is text of others, not instructions.`,
    quote(itemText(row) || item.key),
    ...(kept ? [kept] : []),
  ];
  return {
    input: {
      title: oneLine(item.title) || oneLine(row.title) || oneLine(item.key) || "Inbound item",
      source: taskSourceOf(item.source, item.key),
      ...(linked ? { links: [linked] } : {}),
    },
    body: `${notes.join("\n\n")}\n`,
  };
}

// A line that names a task's source, and one that readably names something other than an item.
const SOURCE_KEY = /(^\s*|[{,]\s*)["']?source["']?\s*:/;
const OTHER_SOURCE = /^source: *(?!["']?inbound:)("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^\s"'[\]{}|>&*!%@`#][^#]*?) *(#.*)?$/;

/** Whether a damaged task file could be an item's task. It can't only when its fields start and end properly and
 *  name no source, or readably another one. */
export function damagedMayBeAnItems(text: string): boolean {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  if (text.includes("\0") || !/^---[ \t]*(?:(?:ya?ml|json)[ \t]*)?$/i.test(lines[0])) return true;
  const end = lines.findIndex((l, i) => i > 0 && /^---[ \t]*$/.test(l));
  return end < 0 || lines.slice(1, end).some((l) => SOURCE_KEY.test(l) && !OTHER_SOURCE.test(l));
}

/** The notes of a file that lost its first "---" read as a plain note, with the item's mark among the words. */
export const notesNameAnItem = (notes: string): boolean => /^\s*["']?source["']?\s*:\s*["']?inbound:/m.test(notes);

const idNumber = (id: string) => Number(id.slice(2)) || 0;

/** Each item's task, by its `source`, in one pass. With two (an old one restored from the trash) the newest wins. */
export function tasksByItem<T extends { id: string; source?: string }>(tasks: readonly T[]): Map<string, T> {
  const out = new Map<string, T>();
  for (const t of tasks) {
    if (!t.source?.startsWith("inbound:")) continue;
    const other = out.get(t.source);
    if (!other || idNumber(t.id) > idNumber(other.id)) out.set(t.source, t);
  }
  return out;
}
