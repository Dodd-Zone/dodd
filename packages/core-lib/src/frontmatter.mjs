import { createRequire } from "node:module";
import { newlineTerminatedLines } from "./linear-text.mjs";

// Stripping a fence works before package installation (plugin setup and hooks).
const require = createRequire(import.meta.url);
const opener = /^\uFEFF?---(?!-)([^\r\n]*)(?:\r?\n|$)/;

export class UnsafeFrontmatterError extends Error {
  constructor(language) {
    super(`frontmatter language "${language}" is not allowed`);
    this.name = "UnsafeFrontmatterError";
    this.language = language;
  }
}

export function splitFrontmatter(raw) {
  if (typeof raw !== "string") throw new TypeError("expected a markdown string");
  const open = opener.exec(raw);
  if (!open) return null;
  const language = open[1].trim().toLowerCase();
  if (!["", "yaml", "yml", "json"].includes(language)) throw new UnsafeFrontmatterError(language);
  // Multiline ^/$ also recognize lone CR, U+2028 and U+2029, which can
  // appear inside valid JSON strings. Only LF/CRLF delimit Markdown lines.
  const fence = /(?<=\n)---[ \t]*(?:\r?\n|(?![\s\S]))/g;
  fence.lastIndex = open[0].length;
  const close = fence.exec(raw);
  if (!close) return null;
  return { open: open[0], yaml: raw.slice(open[0].length, close.index), close: close[0], body: raw.slice(fence.lastIndex), language };
}

/** Characters a header may have when it is written out as JSON. Real notes stay far below it. */
const MAX_HEADER_CHARS = 100_000;
/** Why a header above the limit is not read or written. It names no path and nothing of the file, so a page shows it as it is. */
export const HEADER_TOO_LARGE = `the header is too large (more than ${MAX_HEADER_CHARS.toLocaleString("en-US")} characters when written out)`;

export class HeaderTooLargeError extends Error {
  constructor() {
    super(HEADER_TOO_LARGE);
    this.name = "HeaderTooLargeError";
  }
}

// The dashboard makes a Date of such a text, the other readers keep it: both count it as a Date written out, with its time.
const DATE = /^\d{4}-\d\d?-\d\d?(?:(?:[Tt]|[ \t]+)\d\d?:\d\d:\d\d(?:\.\d*)?(?:[ \t]*(?:Z|[-+]\d\d?(?::\d\d)?))?)?$/;
const DATE_CHARS = '"2026-01-01T00:00:00.000Z"'.length;
const isDate = (value) => value instanceof Date || (typeof value === "string" && value.length <= 40 && DATE.test(value));

/** Whether `data` stays within the limit when it is written out. The measuring stops at the limit. */
function fitsWrittenOut(data) {
  let left = MAX_HEADER_CHARS;
  const todo = [data];
  const text = (s) => (s.length > left ? Infinity : JSON.stringify(s).length);
  while (todo.length) {
    const value = todo.pop();
    if (isDate(value)) left -= DATE_CHARS;
    else if (typeof value === "string") left -= text(value);
    else if (!value || typeof value !== "object") left -= JSON.stringify(value)?.length ?? 0;
    else if (ArrayBuffer.isView(value)) left -= value.byteLength * 4; // each byte as a number and a comma
    else {
      const list = Array.isArray(value) ? value : value instanceof Map ? [...value].flat() : value instanceof Set ? [...value] : null;
      left -= 2;
      if (list) {
        left -= Math.max(0, list.length - 1);
        if (left < 0) return false;
        for (const item of list) todo.push(item);
      } else {
        let comma = 0;
        for (const key in value) {
          left -= text(key) + 1 + comma;
          comma = 1;
          if (left < 0) return false;
          todo.push(value[key]);
        }
      }
    }
    if (left < 0) return false;
  }
  return true;
}

function measured(data) {
  if (!fitsWrittenOut(data)) throw new HeaderTooLargeError();
  return data;
}

function parse(parts, timestamps) {
  if (parts.language === "json") return parts.yaml.trim() ? JSON.parse(parts.yaml) : {};
  return timestamps ? require("js-yaml").safeLoad(parts.yaml) : require("yaml").parse(parts.yaml);
}

// Dashboard dates are Date objects. Tasks and lessons use YAML 1.2 strings.
// A header above the limit throws, as one that can't be parsed does: every reader already names such a file.
export const readData = (parts, timestamps = false) => measured(parse(parts, timestamps));

/** Whether the header of this text is above the limit for one of the readers. One that can't be read for another reason has no size. */
export function isHeaderTooLarge(raw) {
  return [true, false].some((timestamps) => {
    try {
      const parts = splitFrontmatter(raw);
      if (parts) readData(parts, timestamps);
      return false;
    } catch (err) {
      return err instanceof HeaderTooLargeError;
    }
  });
}

function refuseTooLarge(raw) {
  if (isHeaderTooLarge(raw)) throw new HeaderTooLargeError();
}

export function parseFrontmatter(raw) {
  const parts = splitFrontmatter(raw);
  return parts ? { data: readData(parts, true) ?? {}, content: parts.body } : { data: {}, content: raw.replace(/^\uFEFF/, "") };
}

/** A YAML header as a `yaml` Document that writes each number it read as it was typed: 0105551234, 1.10, 0x1F. */
export function headerDocument(text) {
  const yaml = require("yaml");
  const asTyped = (tag) => !/:(?:int|float)$/.test(tag.tag ?? "") ? tag : {
    ...tag,
    // `source` stays when a number is replaced by another: it counts only while it still says the value.
    stringify: (item, ...rest) => (item.source && Object.is(yaml.parse(item.source), item.value) ? item.source : tag.stringify(item, ...rest)),
  };
  return yaml.parseDocument(text, { customTags: (tags) => tags.map(asTyped) });
}

export function joinFrontmatter(header, body) {
  return `---\n${header}\n---\n${body}`;
}

export function stringifyFrontmatter(content, data) {
  const header = require("js-yaml").safeDump(measured(data)).trimEnd();
  const body = content.endsWith("\n") ? content : content + "\n";
  return header === "{}" ? body : joinFrontmatter(header, body);
}

// Input is validated JSON. Token offsets retain JSON whitespace and numeric text.
function jsonProperties(header) {
  const tokens = [...header.matchAll(/"(?:\\[\s\S]|[^"\\])*"|[{}\[\]:,]|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null/g)];
  const properties = [];
  let i = 1;
  while (tokens[i]?.[0] !== "}") {
    const key = tokens[i++];
    i++; // colon
    const start = i;
    let depth = 0;
    do {
      const token = tokens[i++][0];
      if (token === "{" || token === "[") depth++;
      if (token === "}" || token === "]") depth--;
    } while (depth > 0);
    properties.push({ key: JSON.parse(key[0]), keyStart: key.index, start: tokens[start].index, end: tokens[i - 1].index + tokens[i - 1][0].length,
      commaBefore: tokens[start - 3]?.[0] === "," ? tokens[start - 3].index : null,
      commaAfter: tokens[i]?.[0] === "," ? tokens[i].index : null });
    if (tokens[i]?.[0] === ",") i++;
  }
  return properties;
}

/** The text with these fields changed and the rest as it was. Throws when its header is above the limit, before or after. */
export function patchFrontmatter(raw, updates, quoteStrings = false) {
  refuseTooLarge(raw);
  const out = patched(raw, updates, quoteStrings);
  refuseTooLarge(out);
  return out;
}

/** The value of a YAML header that can't be changed line by line: words, a list, or fields between braces. Null for any other. */
function wholeValue(parts) {
  try {
    const value = readData(parts);
    return value && (typeof value !== "object" || Array.isArray(value) || /^\s*\{/.test(parts.yaml)) ? value : null;
  } catch {
    return null; // broken: edited by its lines, as ever
  }
}

function patched(raw, updates, quoteStrings) {
  let parts = splitFrontmatter(raw);
  if (!parts && opener.test(raw)) return raw;
  const whole = parts && parts.language !== "json" ? wholeValue(parts) : null;
  // Words or a list between two lines of --- are text: the fields go into a header above it.
  if (whole && (typeof whole !== "object" || Array.isArray(whole))) parts = null;
  // { title: x } takes no line below it: it is written out as lines first.
  else if (whole) parts.yaml = require("js-yaml").safeDump(whole);
  const eol = parts?.open.match(/\r?\n$/)?.[0] ?? (raw.includes("\r\n") ? "\r\n" : "\n");
  if (parts?.language === "json") {
    // Validate JSON, but use source ranges to edit only the requested values.
    // Serializing parsed data would round large integers and normalize unrelated text.
    const data = readData(parts);
    if (!data || Array.isArray(data) || typeof data !== "object") throw new TypeError("expected a JSON frontmatter object");
    let header = parts.yaml.trim() ? parts.yaml : `{ }${eol}`;
    for (const [key, value] of Object.entries(updates)) {
      const items = jsonProperties(header);
      const pair = [...items].reverse().find(item => item.key === key);
      const replacement = JSON.stringify(value);
      if (replacement === undefined) {
        // Remove all occurrences so an earlier duplicate cannot become effective.
        while (jsonProperties(header).some(item => item.key === key)) {
          const current = jsonProperties(header).findLast(item => item.key === key);
          const start = current.commaAfter !== null ? current.keyStart : current.commaBefore ?? current.keyStart;
          const end = current.commaAfter !== null ? current.commaAfter + 1 : current.end;
          header = header.slice(0, start) + header.slice(end);
        }
        continue;
      }
      if (pair) {
        header = header.slice(0, pair.start) + replacement + header.slice(pair.end);
      } else {
        const end = header.lastIndexOf("}");
        header = header.slice(0, end) + (items.length ? "," : "") + `${eol}  ${JSON.stringify(key)}: ${replacement}${eol}` + header.slice(end);
      }
    }
    return parts.open + header + parts.close + parts.body;
  }
  const lines = newlineTerminatedLines(parts?.yaml ?? "");
  for (const [key, value] of Object.entries(updates)) {
    const replacement = quoteStrings && typeof value === "string"
      ? `${key}: '${value.replace(/'/g, "''")}'${eol}`
      : require("js-yaml").safeDump({ [key]: value }, { lineWidth: -1 }).replace(/\n/g, eol);
    const start = lines.findIndex(line => line.includes(":") && line.split(":", 1)[0].trimEnd() === key);
    if (start < 0) lines.push(replacement);
    else {
      let end = start + 1;
      if (!quoteStrings) {
        while (end < lines.length && /^(?:[ \t]|-(?:\s|$))/.test(lines[end])) end++;
      }
      lines.splice(start, end - start, replacement);
    }
  }
  if (parts) return parts.open + lines.join("") + parts.close + parts.body;
  const bom = raw.startsWith("\uFEFF") ? "\uFEFF" : "";
  return `${bom}---${eol}${lines.join("")}---${eol}${raw.slice(bom.length)}`;
}
