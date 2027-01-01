// POST /api/items/move-inbox — file an inbox note as an item of another kind: { id, toKind, toSlug?, toDomain? }.
// Its title, its text and its properties go along. The note itself goes to inbox/triaged/ and names what it became, so nothing
// of it is lost. One that can't be read is refused with 409, and nothing is written. Answers { id, archivedAs, counts }; with a
// `warning` instead of `archivedAs` where the item is there and the note could not be taken out of the inbox.

import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { splitFrontmatter as partsOf } from "@dodd/core-lib/frontmatter";
import { readToWrite } from "@dodd/core-lib/read-to-write";
import { archiveNote, noteTitleIn, splitFrontmatter, whyNotMoved } from "@dodd/tasks";

import { CONTENT_ROOT } from "@/lib/config";
import { contentModel } from "@/lib/content-model";
import { cantRead } from "@/lib/data/read-error";
import { shownTitle } from "@/lib/inbox-notes";
import { inboxItemPath } from "@/lib/safe-slug";
import { isCaptureKind, scaffoldItem, type ScaffoldResult } from "@/lib/capture";
import { invalidateLinkCache } from "@/lib/links";
import { processingCounts } from "@/lib/data/tasks";
import { makeLogger } from "@/lib/logger";
import { maskSecrets } from "@/lib/mask-secrets.mjs";

const log = makeLogger("items");

/** The item is a regular file whose real parent is the real inbox (a link planted in the inbox cannot lead out). */
function isInsideInbox(inboxDir: string, file: string): boolean {
  try {
    if (!fs.lstatSync(file).isFile()) return false;
    return fs.realpathSync(path.dirname(file)) === fs.realpathSync(inboxDir);
  } catch {
    return false;
  }
}

/** The note as the text of a document, with its title for a heading. A text that begins with the title, as a captured one does, has it once. */
function documentOf(title: string, body: string): string {
  const [first = "", ...rest] = body.trim().split(/\r?\n/);
  const text = first.replace(/^#+\s*/, "").trim() === title ? rest.join("\n") : body;
  return `\n${`# ${title}\n\n${text.trim()}`.trim()}\n`;
}

export async function POST(req: Request) {
  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) || {};
  } catch {
    body = {};
  }
  const { id, toKind, toSlug, toDomain } = body as {
    id?: string;
    toKind?: string;
    toSlug?: string;
    toDomain?: string;
  };

  if (!id || !toKind) return NextResponse.json({ error: "missing id / toKind" }, { status: 400 });
  if (toKind === "inbox-item") return NextResponse.json({ error: "use rename for inbox-only moves" }, { status: 400 });
  if (!isCaptureKind(toKind)) return NextResponse.json({ error: `unsupported toKind: ${toKind}` }, { status: 400 });
  // The id names one Markdown file directly in content/inbox, on every platform: it is read,
  // copied and then moved away, so it may not reach any other folder.
  const inboxDir = path.join(CONTENT_ROOT, "inbox");
  const srcAbs = inboxItemPath(inboxDir, id);
  if (!srcAbs) {
    return NextResponse.json({ error: "id must be an inbox markdown item (inbox/<filename>.md)" }, { status: 400 });
  }
  if (!fs.existsSync(srcAbs) || !isInsideInbox(inboxDir, srcAbs)) return NextResponse.json({ error: "source not found" }, { status: 404 });

  let slug = toSlug;
  if (!slug) slug = path.basename(id, ".md");

  let title: string;
  let note: ReturnType<typeof splitFrontmatter>;
  let typed = "";
  try {
    const raw = readToWrite(srcAbs, `content/${id}`);
    note = splitFrontmatter(raw);
    typed = partsOf(raw)?.yaml ?? "";
    title = shownTitle(noteTitleIn(raw, path.basename(id)), note.body).replace(/\s+/g, " ").trim() || slug;
  } catch (err) {
    const why = cantRead(id, err);
    log.warn(`move-inbox refused`, { id, toKind, error: why });
    return NextResponse.json({ error: `${why} Nothing was changed.` }, { status: 409 });
  }
  const { type: _type, ...carried } = note.data;

  let result: ScaffoldResult;
  try {
    result = scaffoldItem(toKind, { slug, title, domain: toDomain }, documentOf(title, note.body), { ...carried, title }, typed);
  } catch (err) {
    const message = (err as Error).message;
    log.warn(`move-inbox failed`, { id, toKind, error: message });
    const status = message.startsWith("forbidden") ? 403 : message.startsWith("already exists") ? 409 : 400;
    return NextResponse.json({ error: maskSecrets(message) }, { status });
  }

  let archivedAs: string;
  try {
    const label = contentModel().kinds.find((k) => k.id === toKind)?.label ?? toKind;
    archivedAs = archiveNote(CONTENT_ROOT, id, { filed: { as: result.id, kind: toKind }, reason: `Filed as ${label}` });
  } catch (err) {
    log.warn(`move-inbox: the note stays in the inbox`, { id, to: result.id, error: (err as Error).message });
    return NextResponse.json({
      ok: true,
      ...result,
      warning: `${whyNotMoved(err)} Archive or delete it there.`,
      counts: processingCounts(),
    });
  }
  invalidateLinkCache();
  log.info(`moved inbox item`, { from: id, to: result.id });
  return NextResponse.json({ ok: true, ...result, archivedAs, counts: processingCounts() });
}
