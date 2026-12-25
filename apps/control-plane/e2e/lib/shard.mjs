// The order and the parts of the browser specs (run.mjs, --shard <part>/<parts>). No dashboard and no browser involved.

/**
 * Seconds each spec file took on CI; run.mjs prints them ("e2e: <file> took <n> s"). The longest start first and the parts of
 * --shard are filled by these, so a stale figure only makes the parts uneven. A file without one counts as a middle one, and a long
 * one then starts last, while the whole run waits for it: scripts/e2e-shard.selftest.mjs asks for an entry for every file.
 * A new table, by hand: shard-times.mjs beside this file.
 */
export const SECONDS = {
  "38-review-list": 310,
  "42-project-own-tabs": 260,
  "40-lab": 251,
  "38-project-page": 243,
  "46-server-away": 219,
  "36-versions-list": 207,
  "33-jobs-list": 176,
  "36-missions-list": 151,
  "33-feed": 149,
  "39-task-panel": 120,
  "20-ui-actions": 112,
  "42-pack-pages": 109,
  "30-tasks-list": 99,
  "38-review-round": 92,
  "37-library-list": 87,
  "31-page-kit-record": 83,
  "32-inbox-list": 83,
  "12-inbound": 78,
  "34-lessons-list": 73,
  "36-health": 71,
  "39-roadmap-page": 71,
  "35-providers-list": 69,
  "36-overview": 69,
  "27-page-kit": 65,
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

/** How long each file takes, by the figures; a file without one counts as a middle one. */
function costs(seconds) {
  const known = Object.values(seconds).sort((a, b) => a - b);
  const middle = known[Math.floor(known.length / 2)] ?? 1;
  return (file) => seconds[file.replace(/\.spec\.mjs$/, "")] ?? middle;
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
