// The order and the parts of the browser specs (run.mjs, --shard <part>/<parts>). No dashboard and no browser involved.

/**
 * Seconds each spec file took on CI; run.mjs prints them ("e2e: <file> took <n> s"). The longest start first and the parts of
 * --shard are filled by these, so a stale figure only makes the parts uneven: a file without one counts as a middle one.
 * A new table, by hand: shard-times.mjs beside this file.
 */
export const SECONDS = {
  "38-review-list": 304,
  "42-project-own-tabs": 274,
  "40-lab": 260,
  "36-versions-list": 226,
  "38-project-page": 189,
  "33-jobs-list": 170,
  "33-feed": 159,
  "46-server-away": 135,
  "36-missions-list": 132,
  "42-pack-pages": 122,
  "39-task-panel": 120,
  "30-tasks-list": 109,
  "20-ui-actions": 96,
  "31-page-kit-record": 90,
  "37-library-list": 90,
  "32-inbox-list": 86,
  "35-providers-list": 80,
  "36-overview": 78,
  "36-health": 75,
  "39-roadmap-page": 75,
  "12-inbound": 67,
  "27-page-kit": 66,
  "16-shell": 64,
  "33-ui-schedule": 61,
  "34-lessons-list": 59,
  "42-sessions-list": 56,
  "42-report-folds": 55,
  "39-project-settings": 54,
  "39-mission-page": 52,
  "38-review-history": 50,
  "27-ui-panel": 49,
  "20-close-record": 47,
  "25-frame-first": 45,
  "43-session": 45,
  "29-projects-list": 44,
  "43-task-settings": 42,
  "30-ui-transcript": 41,
  "39-project-context": 40,
  "45-error-pages": 40,
  "01-shell-nav": 39,
  "33-jobs-outside": 39,
  "25-outside-pictures": 37,
  "42-tasks-board": 37,
  "20-page-reads": 35,
  "11-library": 33,
  "39-feedback-list": 33,
  "41-command-palette": 31,
  "28-ui-selects": 29,
  "39-feedback": 28,
  "23-ui-inputs": 27,
  "28-roadmaps-list": 25,
  "06-review": 24,
  "07-system-jobs": 24,
  "24-ui-rows": 24,
  "15-layout-sweep": 23,
  "18-inbox-review-behaviour": 23,
  "32-ui-sheet": 21,
  "34-ui-board": 20,
  "00-assertions-selftest": 19,
  "29-ui-compare": 19,
  "29-ui-decision": 18,
  "25-ui-lists": 17,
  "26-ui-feedback": 17,
  "28-ui-reading": 17,
  "29-ui-dates": 17,
  "14-empty": 16,
  "19-tasks-state": 16,
  "38-typed-text": 16,
  "03-tasks-crud": 15,
  "18-phone-shell": 15,
  "02-capture-triage": 14,
  "04-tasks-from-roadmap": 14,
  "08-settings": 14,
  "18-tasks-views": 13,
  "09-projects-hub": 12,
  "31-ui-fields": 12,
  "22-ui-numbers": 10,
  "21-ui-status": 9,
  "30-ui-paths": 9,
  "33-kept-documents": 9,
  "23-ui-charts": 8,
  "44-tab-titles": 7,
  "13-palette": 6,
  "18-dashboard-controls": 6,
  "44-print": 6,
  "19-laptop-inspectors": 5,
  "41-late-script": 5,
  "10-roadmaps": 3,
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

/**
 * The files of one part for "--shard <part>/<parts>", in the order of byLength; every file without it. Each file is in exactly
 * one part: the longest first, each into the part that has the least to do. Throws on a wrong text and on a part with no file.
 */
export function shard(files, text, seconds = SECONDS) {
  const ordered = byLength(files, seconds);
  if (text === undefined) return ordered;
  const [, part, parts] = /^([1-9]\d*)\/([1-9]\d*)$/.exec(text)?.map(Number) ?? [];
  if (!(part <= parts)) throw new Error(`--shard ${JSON.stringify(text)} is not <part>/<parts> with a part from 1 to <parts>, for example 2/4`);
  const of = costs(seconds);
  const loads = new Array(Math.min(parts, ordered.length)).fill(0);
  const mine = ordered.filter((file) => {
    const least = loads.indexOf(Math.min(...loads));
    loads[least] += of(file);
    return least === part - 1;
  });
  if (!mine.length) throw new Error(`--shard ${text} has no spec file: there are only ${ordered.length} to run`);
  return mine;
}
