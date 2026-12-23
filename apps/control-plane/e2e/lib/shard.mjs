// The order and the parts of the browser specs (run.mjs, --shard <part>/<parts>). No dashboard and no browser involved.

/**
 * Seconds each spec file took on CI; run.mjs prints them ("e2e: <file> took <n> s"). The longest start first and the parts of
 * --shard are filled by these, so a stale figure only makes the parts uneven: a file without one counts as a middle one.
 */
export const SECONDS = {
  "33-feed": 141,
  "20-ui-actions": 118,
  "17-task-drafts": 116,
  "31-page-kit-record": 110,
  "30-tasks-list": 92,
  "33-jobs-list": 92,
  "37-library-list": 88,
  "36-missions-list": 85,
  "20-close-record": 77,
  "27-page-kit": 77,
  "16-shell": 70,
  "30-ui-transcript": 56,
  "11-library": 54,
  "27-ui-panel": 53,
  "25-frame-first": 52,
  "32-inbox-list": 51,
  "33-ui-schedule": 51,
  "28-ui-selects": 48,
  "23-ui-inputs": 47,
  "01-shell-nav": 41,
  "24-ui-rows": 40,
  "25-outside-pictures": 39,
  "34-lessons-list": 38,
  "35-providers-list": 37,
  "28-roadmaps-list": 36,
  "15-layout-sweep": 35,
  "06-review": 34,
  "29-projects-list": 34,
  "20-page-reads": 29,
  "29-ui-dates": 28,
  "29-ui-decision": 28,
  "32-ui-sheet": 27,
  "18-inbox-review-behaviour": 26,
  "29-ui-compare": 26,
  "28-ui-reading": 23,
  "14-empty": 21,
  "02-capture-triage": 20,
  "00-assertions-selftest": 19,
  "18-phone-shell": 19,
  "19-tasks-state": 19,
  "03-tasks-crud": 18,
  "18-tasks-views": 18,
  "26-ui-feedback": 17,
  "05-today-decide": 16,
  "18-dashboard-controls": 16,
  "30-ui-paths": 16,
  "22-ui-numbers": 15,
  "31-ui-fields": 15,
  "08-settings": 14,
  "25-ui-lists": 14,
  "07-system-jobs": 13,
  "10-roadmaps": 12,
  "12-inbound-sessions": 12,
  "04-tasks-from-today-roadmap": 10,
  "09-projects-hub": 10,
  "23-ui-charts": 10,
  "21-ui-status": 9,
  "33-kept-documents": 8,
  "13-palette": 5,
  "19-laptop-inspectors": 4,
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
