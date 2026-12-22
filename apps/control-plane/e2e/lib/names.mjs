/**
 * The files `--only` asks for: parts of file names with commas between them; undefined asks for all. Each part must match a file.
 * A typing mistake in one of several would otherwise leave its specs out of a run that ends green.
 */
export function pick(files, only) {
  const names = only?.split(",").map((s) => s.trim());
  const unknown = names?.filter((s) => !s || !files.some((f) => f.includes(s))) ?? [];
  if (unknown.length) throw new Error(`no spec file matches ${unknown.map((s) => JSON.stringify(s)).join(", ")}`);
  return files.filter((f) => !names || names.some((s) => f.includes(s)));
}
