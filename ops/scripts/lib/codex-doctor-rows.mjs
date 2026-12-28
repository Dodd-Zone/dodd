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

const HEAD = "Codex's settings no longer fit this version:";
/** What upgrade.mjs says at the end of an update, and how update.mjs, which runs it, reads that again. */
export const codexText = (rows) => `\n${HEAD}\n${rows.map((r) => `- ${r}`).join('\n')}`;
export function codexSaid(output) {
  const lines = String(output).replace(/\r/g, '').split('\n');
  const at = lines.indexOf(HEAD);
  if (at < 0) return [];
  const end = lines.findIndex((l, i) => i > at && !l.startsWith('- '));
  return lines.slice(at + 1, end < 0 ? lines.length : end).map((l) => l.slice(2));
}
