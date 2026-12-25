/**
 * The rows of doctor's text report that say Codex's settings no longer fit the installed core: a warning of
 * the Codex section, or Dodd hooks that are out of date. None where Dodd is not registered in Codex.
 */
export function codexMisfits(report) {
  const rows = [];
  let inside = false;
  for (const line of String(report).split(/\r?\n/)) {
    if (/^\S/.test(line)) inside = line.trim() === 'Codex';
    else if (inside) rows.push(line.trim());
  }
  if (rows.some((r) => /dodd is not registered in Codex/.test(r))) return [];
  return rows.filter((r) => r.startsWith('WARN') || /^info\s+hooks: .* are out of date/.test(r)).map((r) => r.replace(/^(WARN|info)\s+/, ''));
}
