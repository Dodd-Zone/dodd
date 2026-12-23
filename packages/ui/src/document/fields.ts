import { NO_TEXT, textOf } from '../text.ts';

/** A value the way YAML gives it, in words: yes or no, a list with commas, a date. '' when it is missing or can't be told. */
export function valueWords(value: unknown, depth = 0): string {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return '';
    const [day, time] = value.toISOString().split('T');
    return time === '00:00:00.000Z' ? day : `${day} ${time.slice(0, 5)} UTC`;
  }
  if (typeof value !== 'object' || value === null) return textOf(value);
  if (depth > 2) return '…';
  const each = (one: unknown) => valueWords(one, depth + 1) || NO_TEXT;
  const words = (Array.isArray(value) ? value.map(each) : Object.entries(value).map(([name, one]) => `${name}: ${each(one)}`)).join(', ');
  return !words ? 'None' : depth ? `(${words})` : words;
}
