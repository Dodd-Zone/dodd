// Every text of a page in one file, for the last reading of all words (acceptance list, section 3). `collect` runs in the browser,
// `report` puts what all states of a row said into Markdown, one line for each text, and marks what a reader has to look at.
import fs from "node:fs";
import path from "node:path";
import { allIn } from "./open.mjs";

/** All texts of the page: { text, kind, place, hidden }. A sentence with a link in it is one text; a link or button in it is one of its own too. */
export const collect = (page) => page.evaluate(() => {
  const PLACES = [
    [".dodd-tip, [role='tooltip']", "tooltip"], ["dialog, [role='dialog'], [role='alertdialog']", "dialog"], ["[role='menu'], [role='listbox'], [popover]", "menu or list of choices"], ["[role='status'], [aria-live]", "message"],
    [".dodd-row", "row"], [".dodd-panel, .c-inspector", "panel"], [".dodd-alert, [role='alert']", "alert"], [".dodd-empty", "empty state"], [".dodd-toolbar", "toolbar"],
    [".topbar", "top bar"], ["nav", "menu of the app"], ["main", "page"],
  ];
  const KINDS = [["button, [role='button'], summary", "button"], ["a[href]", "link"], ["h1, h2, h3, h4, h5, h6, [role='heading']", "heading"], ["label, legend, dt, th", "label"], ["[role='option'], [role='menuitem'], option", "choice"], [".dodd-tip, [role='tooltip']", "tooltip"]];
  const NAMES = { "aria-label": "name for screen readers", "aria-description": "name for screen readers", "aria-valuetext": "name for screen readers", "aria-roledescription": "name for screen readers", title: "tooltip", "data-tip": "tooltip", placeholder: "placeholder", alt: "name of a picture" };
  const clean = (text) => text.replace(/\s+/g, " ").trim();
  const word = (list, e, other) => list.find(([selector]) => e.closest(selector))?.[1] ?? other;
  const found = [{ text: clean(document.title), kind: "title of the tab", place: "browser", hidden: false }];
  const add = (e, text, kind) => { if (/\p{L}/u.test(text)) found.push({ text: clean(text), kind, place: word(PLACES, e, "page"), hidden: !seen(e) }); };
  const seen = (e) => e.checkVisibility({ visibilityProperty: true });
  const own = (e) => [...e.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && /\p{L}/u.test(n.data));
  const walk = (e, inside) => {
    if (e.matches("script, style, template, noscript, [hidden][id^='S:']")) return;
    for (const [name, kind] of Object.entries(NAMES)) if (e.hasAttribute(name)) add(e, e.getAttribute(name), kind);
    if (e.matches("input[type='submit'], input[type='button']")) add(e, e.value, "button");
    const target = e.matches("a[href], button, summary, [role='button']");
    if (inside && !seen(e) && seen(e.parentElement)) inside = false; // the text around a hidden one does not have it
    const says = own(e) && (!inside || target);
    if (says) add(e, (seen(e) && e.innerText) || e.textContent, word(KINDS, e, "text"));
    for (const child of e.children) walk(child, inside || says);
  };
  walk(document.body, false);
  return found;
});

/** Words that the redesign took away (rule 4). A person decides: "Today" is still right for a date. */
const GONE = /\b(Today|Library|Dodd status|Packs|Next steps|Pulse|Proposals)\b/;
/** Words that only somebody who builds Dodd knows (rule 1). */
const INSIDE = /\b(needs-you|register|producer|schema|frontmatter|drain)\b/i;
/** Exclamation marks, emoji, arrows and symbols as text (rule 8). */
const SYMBOLS = /!(?=\s|$)|\p{Extended_Pictographic}|[←-⇿▲▼►◄✓✗✕]/u;
const marksOf = (text) => [[GONE, 4], [INSIDE, 1], [SYMBOLS, 8]].flatMap(([word, rule]) => { const hit = word.exec(text)?.[0]; return hit ? [`rule ${rule}: ${hit}`] : []; });

const ending = (w) => (w.length > 3 ? w.replace(/(ies|ing|ed|es|s|e|y)$/, "") : w);
/** The same for "Open project", "open projects" and "Opened project.", also for Retry and Retries, Status and Statuses, Stop and Stopped. */
const stem = (text) => text.toLowerCase().replace(/\d[\d,.]*/g, "0").split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((w) => ending(ending(w)).replace(/(.)\1$/, "$1")).join(" ");
const shape = (text) => text.replace(/\d[\d,.]*/g, "0");
const cell = (text) => text.replaceAll("|", "\\|").replaceAll("\n", " ");

/** What the made-up files of a workspace say, to tell a task's title from a text of the page. */
export function dataOf(ws) {
  const files = allIn(ws).filter((f) => f.isFile() && /\.(md|ya?ml|json|jsonl)$/.test(f.name));
  const textOf = (file) => { try { return fs.readFileSync(file, "utf8"); } catch (e) { if (e.code === "ENOENT") return ""; throw e; } }; // gone since it was listed
  return files.map((f) => textOf(path.join(f.parentPath, f.name))).join("\n").replace(/\s+/g, " ");
}
const isData = (text, data) => (text.split(" ").length > 2 || /^[A-Z]{2,}(-\d+)?$/.test(text)) && data.includes(text);

/** `said`: [{ row, name, state, texts, data }], one for each state and size that was read. `failed`: the states that were not reached. */
export function report(said, failed = []) {
  const texts = new Map();
  const data = new Set();
  for (const { row, state, texts: all, data: made } of said) {
    for (const { text, kind, place, hidden } of all) {
      if (isData(text, made)) { data.add(text); continue; }
      const key = `${shape(text)}|${kind}|${place}`;
      const line = texts.get(key) ?? { text, kind, place, hidden: true, where: new Map() };
      line.hidden &&= hidden;
      line.where.set(row, (line.where.get(row) ?? new Set()).add(state));
      texts.set(key, line);
    }
  }
  const lines = [...texts.values()];
  const same = new Map();
  for (const { text } of lines) same.set(stem(text), (same.get(stem(text)) ?? new Set()).add(shape(text)));
  // "1 task" beside "2 tasks" is right as it is.
  const twins = (text) => (/\d/.test(text) ? [] : [...same.get(stem(text))].filter((other) => other !== shape(text)));
  const rows = [...new Set(said.map((s) => s.row))];
  const out = [`# Texts of ${rows.join(", ")}`, "", `${lines.length} texts, ${data.size} more come from the made-up data. A text that differs only in its numbers stands here once.`, "",
    "Not in here: the choices of a menu that is closed, and what only a press or a hover adds to the page.", "",
    ...(failed.length ? [`**Not reached, so their texts are missing:** ${failed.join(", ")}`, ""] : [])];
  for (const row of rows) {
    out.push(`## ${row} ${said.find((s) => s.row === row).name}`, "", "| Text | Kind | Place | States | Look at |", "|---|---|---|---|---|");
    const all = new Set(said.filter((s) => s.row === row).map((s) => s.state));
    for (const { text, kind, place, hidden, where } of lines.filter((l) => l.where.has(row)).sort((a, b) => a.place.localeCompare(b.place) || a.kind.localeCompare(b.kind) || a.text.localeCompare(b.text))) {
      const states = where.get(row);
      const marks = [...marksOf(text), ...twins(text).map((other) => `also "${other}"`)];
      out.push(`| ${[text, kind, hidden ? `${place}, not on the screen` : place, states.size === all.size && all.size > 1 ? "all" : [...states].join(", "), marks.join("; ")].map(cell).join(" | ")} |`);
    }
    out.push("");
  }
  out.push("## Taken for made-up data", "", ...[...data].sort().map((text) => `- ${text}`), "");
  return out.join("\n");
}
