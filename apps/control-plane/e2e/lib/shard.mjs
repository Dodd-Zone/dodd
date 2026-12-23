// The order and the parts of the browser specs (run.mjs, --shard <part>/<parts>). No dashboard and no browser involved.

/**
 * Seconds each spec file took on CI; run.mjs prints them ("e2e: <file> took <n> s"). The longest start first and the parts of
 * --shard are filled by these, so a stale figure only makes the parts uneven: a file without one counts as a middle one.
 */
export const SECONDS = {
  "31-page-kit-record": 128,
  "33-feed": 112,
  "33-jobs-list": 109,
  "36-versions-list": 104,
  "36-missions-list": 89,
  "17-task-drafts": 88,
  "32-inbox-editor": 80,
  "20-ui-actions": 77,
  "30-tasks-list": 69,
  "16-shell": 60,
  "27-page-kit": 60,
  "27-ui-panel": 54,
  "33-ui-schedule": 53,
  "20-close-record": 50,
  "37-library-list": 50,
  "11-library": 47,
  "35-providers-list": 46,
  "28-ui-selects": 45,
  "32-inbox-list": 43,
  "34-lessons-list": 39,
  "25-outside-pictures": 36,
  "30-ui-transcript": 34,
  "18-inbox-review-behaviour": 33,
  "29-projects-list": 30,
  "25-frame-first": 29,
  "18-dashboard-controls": 27,
  "28-roadmaps-list": 26,
  "06-review": 24,
  "15-layout-sweep": 24,
  "29-ui-decision": 24,
  "28-ui-reading": 22,
  "18-phone-shell": 21,
  "20-page-reads": 21,
  "24-ui-rows": 21,
  "29-ui-dates": 21,
  "01-shell-nav": 20,
  "05-today-decide": 20,
  "14-empty": 20,
  "00-assertions-selftest": 19,
  "02-capture-triage": 19,
  "25-ui-lists": 19,
  "19-tasks-state": 18,
  "29-ui-compare": 18,
  "23-ui-inputs": 17,
  "32-ui-sheet": 17,
  "08-settings": 16,
  "18-tasks-views": 15,
  "12-inbound-sessions": 14,
  "26-ui-feedback": 14,
  "04-tasks-from-today-roadmap": 13,
  "22-ui-numbers": 13,
  "31-ui-fields": 13,
  "03-tasks-crud": 9,
  "07-system-jobs": 9,
  "23-ui-charts": 8,
  "30-ui-paths": 8,
  "09-projects-hub": 7,
  "21-ui-status": 6,
  "13-palette": 5,
  "33-kept-documents": 5,
  "19-laptop-inspectors": 3,
  "10-roadmaps": 2,
  "41-lab-all-1": 1,
  "41-lab-all-2": 1,
  "41-lab-all-3": 1,
  "00-names-selftest": 1,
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
