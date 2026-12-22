// The text of a document's "## Related" list, for related-links.ts (server) and the note editor
// (browser): adding a line at the end of the list, and taking a link out. Blanks between words stay
// as they are; only the end of the text is trimmed.

/** A document with one more line in the "## Related" list at its end, starting one if needed. */
export function withRelatedLine(raw: string, line: string): string {
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  const text = raw.trimEnd();
  // An existing "## Related" section that is the last one: add to its list.
  const lines = text.split(/\r?\n/);
  let heading = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (/^##\s+Related\s*$/i.test(lines[i])) {
      heading = i;
      break;
    }
    if (/^#{1,2}\s/.test(lines[i])) break;
  }
  return heading >= 0 ? `${text}${eol}${line}${eol}` : `${text}${eol}${eol}## Related${eol}${eol}${line}${eol}`;
}

/** Add "- [[link]]" to the "## Related" list at the end, starting one if needed. */
export function withRelated(body: string, link: string): string {
  const text = body.trimEnd();
  const lines = text.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    if (/^##\s+Related\s*$/i.test(lines[i])) return `${text}\n- ${link}\n`;
    if (/^#{1,2}\s/.test(lines[i])) break;
  }
  return `${text}${text ? "\n\n" : ""}## Related\n\n- ${link}\n`;
}

const HEADING = "## Related";

/** A body whose last list was emptied: without a "## Related" at the end (any case), and with blanks
 *  at the end, if there are any, as one newline. */
function withoutEmptyRelated(body: string): string {
  const trimmed = body.trimEnd();
  const text = trimmed.slice(-HEADING.length).toLowerCase() === HEADING.toLowerCase() ? trimmed.slice(0, -HEADING.length) : body;
  const end = text.trimEnd();
  return end.length === text.length ? text : `${end}\n`;
}

/** Remove one link: its whole line when it is a list item of its own. */
export function withoutLink(body: string, raw: string): string {
  const lines = body.split("\n");
  const i = lines.findIndex((l) => l.includes(raw));
  if (i < 0) return body;
  if (lines[i].trim().replace(/^[-*]\s+/, "") === raw) lines.splice(i, 1);
  else lines[i] = lines[i].replace(raw, "").replace(/\s{2,}/g, " ");
  return withoutEmptyRelated(lines.join("\n"));
}
