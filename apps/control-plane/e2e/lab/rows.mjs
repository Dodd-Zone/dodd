// Every row of the redesign's acceptance list with its states. A row whose page has a file in states/ is ready as far as that file says;
// any other waits for its states, which come with the step it names. `common` are the states that every page has.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const COMMON = [
  "loading", "empty", "no-match", "source-unreadable", "unreadable", "old-data", "unknown-record", "long", "one", "many", "change-fails", "offline", "read-only",
];

/** Row, page or part, the step that builds it, its own states. */
const ROWS = [
  ["P01", "Overview", "RD-51", "all-quiet changed-since no-yesterday kind-unreadable phone-focus"],
  ["P02", "Review, waiting", "RD-52", "queue-clear kind-unreadable already-decided decision-fails changed-while-open several-chosen"],
  ["P03", "Review, one item", "RD-52", "question lesson-candidate lesson-change knowledge-update activation proposal inbound feedback stale-base own-answer ask-for-changes reject-several"],
  ["P04", "Review, history", "RD-52", "page-2 record-missing"],
  ["P05", "Tasks, list", "RD-50", "file-unreadable settings-ignored filter-chip filter-sheet"],
  ["P06", "Task, panel and page", "RD-29", "mine agents in-trash save-conflict unsaved phone-focus"],
  ["P07", "Create task", "RD-29", "wrong-input save-fails draft-kept"],
  ["P08", "Tasks, board", "RD-49", "empty-column many-cards move-by-keyboard move-fails"],
  ["P09", "Task settings", "RD-68", "settings-ignored empty-trash status-in-use leaving"],
  ["P10", "Missions, list", "RD-54", "on-hold completed no-project"],
  ["P11", "Mission", "RD-55", "draft active on-hold complete status-fails no-roadmap files-unreadable"],
  ["P12", "Roadmaps, list", "RD-56", "drifting no-project closed-by-hand broken-file"],
  ["P13", "Roadmap", "RD-56", "stream-unreadable blocked-waiting-closed old-pr-state"],
  ["P14", "Inbox", "RD-53", "unreadable-notes note-gone processed archive-undo delete-undo"],
  ["P15", "Inbound", "RD-57", "source-failed source-partly promoted"],
  ["P16", "Projects, list", "RD-58", "unknown-labels broken-files without-project folder-missing key-taken"],
  ["P17", "Project, Overview tab", "RD-59", "quiet tab-gone worktrees-off worktrees-on own-values"],
  ["P18", "Project: Tasks, Missions, Roadmaps", "RD-82", "no-tasks no-missions no-roadmaps"],
  ["P19", "Project: Context", "RD-59", "no-context context-unreadable main-sources"],
  ["P20", "Project: Settings", "RD-59", "save-fails folder-missing logo-too-big archived leaving"],
  ["P21", "Project: report and app", "RD-60", "file-missing not-approved error question"],
  ["P22", "Library", "RD-61", "unread-report item-gone image code large-file broken-link newer-file"],
  ["P23", "Lessons", "RD-62", "paused problem waiting"],
  ["P24", "Knowledge, Health", "RD-62", "all-healthy group-1 group-2 group-3 group-4 check-failed"],
  ["P25", "Sessions", "RD-63", "tool-unreadable session-gone live very-long words-found by-me by-agents all stopped-early"],
  ["P26", "Feed", "RD-81", "quiet-range every-kind record-gone"],
  ["P27", "Jobs", "RD-64", "off failed running late never-ran outside-schedule restart-needed log-cut try-again"],
  ["P28", "Versions and updates", "RD-65", "up-to-date update-ready held outside-version off update-running update-failed rolled-back restart"],
  ["P29", "Providers", "RD-66", "readable folder-missing not-a-session-folder save-fails"],
  ["P30", "Feedback reports", "RD-67", "waiting-for-approval with-image without-image details-emptied"],
  ["P31", "Pack pages", "RD-68", "no-snapshot pack-off source-missing unknown-page"],
  ["S01", "Menu", "RD-48", "folded count-partial long-names short-window"],
  ["S02", "Top bar, tabs, trail", "RD-21", "long-trail full-page many-tabs"],
  ["S03", "Command palette", "RD-69", "empty-query nothing-found source-unreadable tags commands"],
  ["S04", "Capture", "RD-69", "kept-text save-fails keyboard-open"],
  ["S05", "More sheet", "RD-69", "signed-out"],
  ["S06", "Feedback dialog", "RD-67", "each-kind no-image image-chosen image-removed file-refused details-changed details-emptied save-fails"],
  ["S07", "Other dialogs", "RD-70", "working fails escape focus-returns"],
  ["S08", "Toasts", "RD-70", "two-at-once with-undo with-open failed"],
  ["S09", "Not found", "RD-70", "old-address typing-error deleted-record"],
  ["S10", "Error pages", "RD-70", "one-page whole-app not-reachable restarting"],
  ["S11", "Tab titles and icons", "RD-70", "with-count record-title"],
  ["S12", "Old addresses", "RD-70", "with-filter with-record unknown-value"],
  ["S13", "View Kit", "RD-70", "old-report new-report as-a-file"],
  ["S14", "Printing, zoom, motion", "RD-71", "zoom-200 motion-off print"],
].map(([row, name, step, own]) => ({ row, name, step, states: [...own.split(" "), ...(row.startsWith("P") ? COMMON.filter((s) => !own.split(" ").includes(s)) : [])] }));

/**
 * What the files of a folder say of their rows, { <row>: page }: each file exports a page under the name of its row. A new page is a new
 * file and no line here. Throws on two files with one row, and on an export that is no row, which nothing would ever open.
 */
export async function pagesIn(folder, rows) {
  const from = {}, pages = {};
  // What a computer or an editor puts there by itself is passed over.
  for (const file of fs.readdirSync(folder).filter((f) => !f.startsWith(".") && f.toLowerCase() !== "desktop.ini").sort()) {
    if (!file.endsWith(".mjs")) throw new Error(`${file} is no .mjs file, so nothing in it would be found`);
    const found = Object.entries(await import(pathToFileURL(path.join(folder, file)).href));
    if (!found.length) throw new Error(`${file} exports no row`);
    for (const [row, page] of found) {
      if (!rows.includes(row)) throw new Error(`${file} exports "${row}", which is no row of the acceptance list`);
      if (from[row]) throw new Error(`${from[row]} and ${file} both have the row ${row}`);
      from[row] = file;
      pages[row] = page;
    }
  }
  return pages;
}

const PAGES = await pagesIn(path.join(import.meta.dirname, "states"), ROWS.map((r) => r.row));

/**
 * All rows: { row, name, step, page?, states: { <name>: { ready, spec?, why? } } }. `page` holds what its states share (states/*.mjs).
 * A page's file says of each state of its row how to reach it, or in a text what it waits for or why the page has no such state.
 */
export const LAB = ROWS.map(({ states, ...row }) => {
  const page = PAGES[row.row];
  const names = page ? [...new Set(["default", ...states, ...Object.keys(page.states)])] : states;
  return {
    ...row, page,
    states: Object.fromEntries(names.map((name) => {
      const spec = page ? page.states[name] : `waits for its states (${row.step})`;
      if (!spec) throw new Error(`${row.row} ${name}: its page says nothing about this state (e2e/lab/states)`);
      return [name, typeof spec === "string" ? { ready: false, why: spec } : { ready: true, spec }];
    })),
  };
});

/** "P16", "P16 unknown-labels", "P16,P05" or "all": [{ row, names }] of the ready states. Throws on a name that isn't there or not ready. */
export function find(words) {
  const [rows, ...names] = words;
  const chosen = rows === "all" ? LAB.filter((r) => r.page) : (rows ?? "").split(",").map((id) => LAB.find((r) => r.row === id) ?? stop(`no row called "${id}"`));
  return chosen.map((r) => {
    for (const name of names) {
      const state = (Object.hasOwn(r.states, name) && r.states[name]) || stop(`${r.row} has no state called "${name}". It has: ${Object.keys(r.states).join(", ")}`);
      if (!state.ready) stop(`${r.row} ${name} ${state.why}`);
    }
    const ready = Object.keys(r.states).filter((name) => r.states[name].ready);
    if (!ready.length) stop(`${r.row} waits for its states (${r.step})`);
    return { ...r, names: names.length ? names : ready };
  });
}
function stop(text) { throw new Error(text); }
