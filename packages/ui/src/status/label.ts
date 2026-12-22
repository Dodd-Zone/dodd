import { isStatusName, STATUS_KINDS, STATUS_LABEL, STATUS_TONES, TONE_LABEL, type StatusName } from './glyphs.ts';

/** What a label with no meaning of its own is shown as: the hollow circle in grey. */
const NEUTRAL: StatusName = 'todo';

const key = (label: string): string => label.trim().replace(/\s+/g, ' ').toLowerCase();

/** The words the design gives a tone, besides each status's own word ("Done", "Needs attention"). */
const KNOWN = new Map<string, StatusName>([
  ...STATUS_KINDS.flatMap((k) => [[k, k], [key(STATUS_LABEL[k]), k]] as const),
  ...STATUS_TONES.flatMap((t) => [[t, t], [key(TONE_LABEL[t]), t]] as const),
  ['applied', 'done'], ['complete', 'done'], ['approved', 'done'], ['answered', 'done'], ['kept', 'done'], ['sent as an issue', 'done'],
  ['rejected', 'failed'], ['withdrawn', 'off'], ['on', 'healthy'], ['active', 'healthy'], ['open', NEUTRAL], ['returned', 'attention'],
  ['doing', 'running'], ['dropped', 'skipped'], ['on track', 'healthy'], ['quiet', 'off'],
]);

/**
 * The status for a label that comes from data: `<Status {...statusOf(item.state)} />`. It never throws. `map` adds or
 * replaces words for one place; letter case and spacing don't matter. A word nobody mapped is neutral and keeps its own
 * text; a missing one, or anything that is not text, is "Unknown".
 */
export function statusOf(label: unknown, map: Readonly<Record<string, StatusName>> = {}): { kind: StatusName; label: string } {
  if (typeof label !== 'string' || !label.trim()) return { kind: 'unknown', label: TONE_LABEL.unknown };
  const word = key(label);
  const own = Object.entries(map).find(([name]) => key(name) === word)?.[1];
  return { kind: isStatusName(own) ? own : (KNOWN.get(word) ?? NEUTRAL), label: label.trim() };
}
