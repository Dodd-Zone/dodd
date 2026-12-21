// Linear-time trims of slashes and path separators. A pattern such as /\/+$/ tries every start of
// a run of slashes and, with a character after the run, rescans the run from each: quadratic on a
// long run. These read the end of the text once. Only the ends are cut; a slash inside a text is
// never touched. trim-text.selftest.mjs keeps each former pattern as a reference.

/** text.replace(/\/+$/, "") */
export function trimTrailingSlashes(text) {
  let end = text.length;
  while (end > 0 && text.charCodeAt(end - 1) === 47) end--;
  return end === text.length ? text : text.slice(0, end);
}

/** text.replace(/^\/+|\/+$/g, "") */
export function trimSlashes(text) {
  let start = 0;
  let end = text.length;
  while (start < end && text.charCodeAt(start) === 47) start++;
  while (end > start && text.charCodeAt(end - 1) === 47) end--;
  return text.slice(start, end);
}

/** text.replace(/[\\/]+$/, "") */
export function trimTrailingSeparators(text) {
  let end = text.length;
  while (end > 0 && (text.charCodeAt(end - 1) === 47 || text.charCodeAt(end - 1) === 92)) end--;
  return end === text.length ? text : text.slice(0, end);
}
