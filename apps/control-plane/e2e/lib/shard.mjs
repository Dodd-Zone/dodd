// The order and the parts of the browser specs (run.mjs, --shard <part>/<parts>), and which files run in pieces. No dashboard and no
// browser involved.

/**
 * Seconds each spec file took on CI; run.mjs prints them ("e2e: <file> took <n> s"). The longest start first and the parts of
 * --shard are filled by these, so a stale figure only makes the parts uneven. A file without one counts as a middle one, and a long
 * one then starts last, while the whole run waits for it: scripts/e2e-shard.selftest.mjs asks for an entry for every file.
 * A new table, by hand: shard-times.mjs beside this file.
 *
 * Several figures: the file runs in that many pieces (pieces.mjs), and these are their seconds. No part of the suite can end before its
 * longest file, so scripts/e2e-shard.selftest.mjs asks for pieces, about 50 s each, where a file takes more than 90 s. To cut one, write
 * its seconds divided by the pieces, as many times as there are pieces. Each step must then do without the ones before it, and a file that
 * writes on a shared dashboard stays whole: server "rw", and the example of the page kit, whose records live in the memory of "ro".
 */
export const SECONDS = {
  "38-review-list": [71, 36, 43, 31, 70, 34, 43],
  "42-project-own-tabs": [56, 40, 34, 67, 48, 27],
  "40-lab": [39, 46, 56, 58, 32, 32],
  "38-project-page": [65, 76, 36, 37, 37],
  "46-server-away": [53, 41, 51, 34, 49],
  "36-versions-list": [44, 34, 67, 41, 30],
  "33-jobs-list": [45, 35, 33, 70],
  "36-missions-list": [59, 31, 31, 36],
  "33-feed": [43, 74, 37],
  "39-task-panel": [46, 28, 51],
  "20-ui-actions": [28, 57, 32],
  "42-pack-pages": [37, 29, 49],
  "30-tasks-list": [34, 68],
  "38-review-round": [62, 33],
  "37-library-list": [56, 34],
  "31-page-kit-record": 83,
  "32-inbox-list": [46, 40],
  "12-inbound": 78,
  "34-lessons-list": [33, 43],
  "36-health": [46, 28],
  "39-roadmap-page": [45, 29],
  "36-overview": [43, 30],
  "35-providers-list": [21, 51],
  "27-page-kit": [48, 20],
  "33-ui-schedule": 59,
  "16-shell": 57,
  "42-sessions-list": 54,
  "39-project-settings": 50,
  "43-session": 50,
  "42-report-folds": 49,
  "39-mission-page": 46,
  "27-ui-panel": 44,
  "20-close-record": 43,
  "43-task-settings": 43,
  "20-page-reads": 41,
  "38-review-history": 41,
  "11-library": 40,
  "42-report-lines": 40,
  "01-shell-nav": 39,
  "25-frame-first": 39,
  "30-ui-transcript": 38,
  "25-outside-pictures": 35,
  "33-jobs-outside": 35,
  "29-projects-list": 33,
  "39-project-context": 33,
  "41-command-palette": 33,
  "45-error-pages": 33,
  "28-ui-selects": 28,
  "39-feedback": 28,
  "06-review": 27,
  "39-feedback-list": 27,
  "24-ui-rows": 24,
  "07-system-jobs": 23,
  "15-layout-sweep": 23,
  "18-inbox-review-behaviour": 23,
  "32-ui-sheet": 22,
  "29-ui-dates": 21,
  "42-tasks-board": 21,
  "23-ui-inputs": 19,
  "26-ui-feedback": 19,
  "28-ui-reading": 19,
  "00-assertions-selftest": 18,
  "25-ui-lists": 18,
  "28-roadmaps-list": 18,
  "29-ui-decision": 18,
  "34-ui-board": 18,
  "18-tasks-views": 17,
  "29-ui-compare": 16,
  "38-typed-text": 16,
  "19-tasks-state": 15,
  "08-settings": 13,
  "02-capture-triage": 12,
  "14-empty": 12,
  "18-phone-shell": 12,
  "31-ui-fields": 12,
  "04-tasks-from-roadmap": 10,
  "21-ui-status": 10,
  "22-ui-numbers": 10,
  "03-tasks-crud": 9,
  "09-projects-hub": 9,
  "30-ui-paths": 8,
  "23-ui-charts": 6,
  "33-kept-documents": 6,
  "44-tab-titles": 6,
  "13-palette": 5,
  "18-dashboard-controls": 5,
  "44-print": 5,
  "19-laptop-inspectors": 3,
  "41-late-script": 3,
  "10-roadmaps": 2,
  "00-names-selftest": 1,
  "41-lab-all-1": 1,
  "41-lab-all-2": 1,
  "41-lab-all-3": 1,
  "41-lab-all-4": 1,
};

/** "38-review-list.spec.mjs#2/7" is the second of seven pieces of that file: which file, and which piece (undefined for a whole file). */
export const pieceOf = (name) => {
  const [file, piece] = name.split("#");
  return { file, piece };
};

const nameOf = (file) => file.replace(/\.spec\.mjs$/, "");

/** How long a whole file takes, all its pieces together; undefined without a figure. */
export const secondsOf = (file, seconds = SECONDS) => {
  const figure = seconds[nameOf(file)];
  return Array.isArray(figure) ? figure.reduce((a, b) => a + b, 0) : figure;
};

/** The files, each one with several figures as that many pieces. run.mjs starts each piece by itself, so they can run in several parts. */
export function inPieces(files, seconds = SECONDS) {
  return files.flatMap((file) => {
    const figure = seconds[nameOf(file)];
    if (Array.isArray(figure) && !figure.length) throw new Error(`lib/shard.mjs: ${nameOf(file)} has an empty list of seconds, so none of its steps would run`);
    return Array.isArray(figure) ? figure.map((_, i) => `${file}#${i + 1}/${figure.length}`) : [file];
  });
}

/** How long each file or piece takes, by the figures; a file without one counts as a middle one. */
function costs(seconds) {
  const known = Object.keys(seconds).map((name) => secondsOf(name, seconds)).sort((a, b) => a - b);
  const middle = known[Math.floor(known.length / 2)] ?? 1;
  return (name) => {
    const { file, piece } = pieceOf(name);
    return piece ? seconds[nameOf(file)][Number.parseInt(piece, 10) - 1] : secondsOf(file, seconds) ?? middle;
  };
}

/** A copy of the files, the longest first; equal ones by name. */
export function byLength(files, seconds = SECONDS) {
  const of = costs(seconds);
  return [...files].sort((a, b) => of(b) - of(a) || a.localeCompare(b));
}

/** What one part takes on in a pull request before another part starts: seconds of the clock, three spec files at a time. */
const PART_SECONDS = 60;
const AT_ONCE = 3;

/**
 * How many of `parts` a short list of specs is worth: each part builds the dashboard first (about a minute), and none can end
 * before its longest spec. The whole suite always takes them all.
 */
export function partsWorth(files, parts, seconds = SECONDS) {
  const each = files.map(costs(seconds));
  const target = Math.max(PART_SECONDS, ...each) * AT_ONCE;
  return Math.min(parts, Math.max(1, Math.ceil(each.reduce((a, b) => a + b, 0) / target)));
}

/**
 * The files of one part for "--shard <part>/<parts>", in the order of byLength; every file without it. Each file is in exactly
 * one part: the longest first, each into the part that has the least to do. Throws on a wrong text and on a part with no file.
 * `short`: the list is what a pull request can affect, not the suite: it takes only the parts it is worth, the others are empty.
 */
export function shard(files, text, seconds = SECONDS, { short = false } = {}) {
  const ordered = byLength(files, seconds);
  if (text === undefined) return ordered;
  const [, part, parts] = /^([1-9]\d*)\/([1-9]\d*)$/.exec(text)?.map(Number) ?? [];
  if (!(part <= parts)) throw new Error(`--shard ${JSON.stringify(text)} is not <part>/<parts> with a part from 1 to <parts>, for example 2/4`);
  if (short && !ordered.length) return [];
  const of = costs(seconds);
  const loads = new Array(Math.min(short ? partsWorth(ordered, parts, seconds) : parts, ordered.length)).fill(0);
  const mine = ordered.filter((file) => {
    const least = loads.indexOf(Math.min(...loads));
    loads[least] += of(file);
    return least === part - 1;
  });
  if (!mine.length && !short) throw new Error(`--shard ${text} has no spec file: there are only ${ordered.length} to run`);
  return mine;
}
