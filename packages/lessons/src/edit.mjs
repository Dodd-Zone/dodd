// Frontmatter edits that keep a file's layout: the YAML is edited as a document
// (comments, key order and quoting stay), the body is left byte for byte, and the
// write is atomic. Used for lessons, vault items and memory files.

import path from "node:path";
import { writeFileAtomic, yamlLib } from "./store.mjs";

import { readToWrite } from "../../core-lib/src/read-to-write.mjs";
import { HeaderTooLargeError, isHeaderTooLarge, joinFrontmatter, splitFrontmatter as split, readData, patchFrontmatter } from "../../core-lib/src/frontmatter.mjs";

export function splitFrontmatter(text) {
  const parts = split(text);
  if (!parts) return null;
  const ending = parts.yaml.match(/\r?\n$/)?.[0] ?? "";
  return { open: parts.open, yaml: parts.yaml.slice(0, parts.yaml.length - ending.length), close: ending + parts.close, body: parts.body };
}

/**
 * Apply `mutate(doc)` to the YAML Document of a file's frontmatter and write it back.
 * `doc` is a `yaml` Document: use doc.set / doc.setIn / doc.get / doc.getIn / doc.toJS.
 * `mutate` also gets the text the edit is made on, so it can refuse one it doesn't expect.
 * Throws when the file is not UTF-8 or has no frontmatter, it does not parse or is above the limit for its size: never guesses. The message
 * names the file by its folder and name (a page shows it), never by its full path.
 */
export function editFrontmatter(file, mutate) {
  const yaml = yamlLib();
  if (!yaml) throw new Error("the yaml parser is not available");
  const name = `${path.basename(path.dirname(file))}/${path.basename(file)}`;
  const text = readToWrite(file, name), parts = split(text);
  if (!parts) throw new Error(`${name} has no frontmatter`);
  if (parts.language === "json") {
    const before = readData(parts);
    const doc = new yaml.Document(before);
    mutate(doc, text);
    const after = doc.toJS();
    const updates = Object.create(null);
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) updates[key] = after[key];
    }
    writeFileAtomic(file, patchFrontmatter(text, updates));
    return after;
  }
  const doc = yaml.parseDocument(parts.yaml);
  if (doc.errors.length) throw new Error(`${name}: frontmatter does not parse (${doc.errors[0].message})`);
  // Read as every reader reads it, before the edit and after: neither a header above the limit nor one that would be.
  const read = (yaml) => {
    try {
      return readData({ ...parts, yaml });
    } catch (e) {
      e.message = `${name}: ${e.message}`; // still the same kind of error
      throw e;
    }
  };
  read(parts.yaml);
  mutate(doc, text);
  const eol = parts.open.endsWith("\r\n") ? "\r\n" : "\n";
  const out = doc.toString({ lineWidth: 0, flowCollectionPadding: false }).replace(/\n/g, eol);
  read(out);
  writeFileAtomic(file, parts.open + out + parts.close + parts.body);
  return doc.toJS();
}

/** A new Markdown file from a frontmatter object and a body. Throws when its header is above the limit for its size. */
export function renderDoc(frontmatter, body = "") {
  const yaml = yamlLib();
  if (!yaml) throw new Error("the yaml parser is not available");
  const fm = yaml.stringify(frontmatter, { lineWidth: 0, flowCollectionPadding: false }).replace(/\n$/, "");
  const b = body.startsWith("\n") ? body : `\n${body}`;
  const text = joinFrontmatter(fm, b.endsWith("\n") ? b : b + "\n");
  if (isHeaderTooLarge(text)) throw new HeaderTooLargeError();
  return text;
}
