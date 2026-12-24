// The order and the parts of the browser specs (run.mjs, --shard <part>/<parts>). No dashboard and no browser involved.

/**
 * Seconds each spec file took on CI; run.mjs prints them ("e2e: <file> took <n> s"). The longest start first and the parts of
 * --shard are filled by these, so a stale figure only makes the parts uneven: a file without one counts as a middle one.
 * A new table, by hand: shard-times.mjs beside this file.
 */
export const SECONDS = {
  "42-project-own-tabs": 403,
  "38-review-list": 236,
  "40-lab": 218,
  "38-project-page": 186,
  "33-jobs-list": 182,
  "36-versions-list": 180,
  "33-feed": 136,
  "31-page-kit-record": 123,
  "36-missions-list": 114,
  "39-task-panel": 102,
  "33-ui-schedule": 94,
  "20-ui-actions": 89,
  "30-tasks-list": 87,
  "16-shell": 82,
  "36-overview": 82,
  "32-inbox-list": 75,
  "34-lessons-list": 75,
  "37-library-list": 75,
  "39-roadmap-page": 75,
  "36-health": 74,
  "42-pack-pages": 65,
  "42-sessions-list": 61,
  "12-inbound": 58,
  "27-page-kit": 56,
  "20-close-record": 52,
  "39-project-settings": 52,
  "33-jobs-outside": 50,
  "43-session": 48,
  "27-ui-panel": 47,
  "25-frame-first": 46,
  "43-task-settings": 44,
  "11-library": 42,
  "39-mission-page": 39,
  "30-ui-transcript": 35,
  "38-review-history": 35,
  "25-outside-pictures": 33,
  "41-command-palette": 33,
  "01-shell-nav": 31,
  "20-page-reads": 30,
  "35-providers-list": 30,
  "39-feedback": 28,
  "28-ui-selects": 27,
  "15-layout-sweep": 26,
  "39-project-context": 26,
  "29-projects-list": 25,
  "06-review": 23,
  "18-inbox-review-behaviour": 23,
  "42-tasks-board": 23,
  "23-ui-inputs": 22,
  "32-ui-sheet": 22,
  "39-feedback-list": 19,
  "24-ui-rows": 18,
  "28-ui-reading": 18,
  "38-typed-text": 18,
  "18-tasks-views": 17,
  "28-roadmaps-list": 17,
  "29-ui-dates": 17,
  "34-ui-board": 17,
  "00-assertions-selftest": 16,
  "07-system-jobs": 16,
  "26-ui-feedback": 16,
  "29-ui-compare": 16,
  "18-phone-shell": 15,
  "29-ui-decision": 15,
  "14-empty": 14,
  "31-ui-fields": 13,
  "09-projects-hub": 12,
  "25-ui-lists": 11,
  "08-settings": 10,
  "19-tasks-state": 10,
  "03-tasks-crud": 9,
  "22-ui-numbers": 9,
  "02-capture-triage": 8,
  "04-tasks-from-roadmap": 8,
  "21-ui-status": 7,
  "23-ui-charts": 7,
  "30-ui-paths": 7,
  "33-kept-documents": 7,
  "18-dashboard-controls": 6,
  "44-tab-titles": 5,
  "13-palette": 4,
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
