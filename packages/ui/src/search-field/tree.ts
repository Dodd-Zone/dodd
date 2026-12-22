import { iconTree } from '../icons/svg.ts';
import { el, toHtml, type El } from '../markup.ts';
import { textOr } from '../text.ts';
import { tipTree } from '../tooltip/tip.ts';

export interface SearchFieldOptions {
  /** What is searched: "Search tasks". The field's name, and its placeholder unless there is another one. */
  label: string;
  placeholder?: string;
  /** How many results the host found. Leave it out while there is nothing to count. */
  results?: number;
  className?: string;
}

/** "12 results", "1 result", "No results"; nothing for a number that is missing or cannot be a count. */
export function resultWords(results: unknown): string {
  if (typeof results !== 'number' || !Number.isInteger(results) || results < 0) return '';
  return results === 0 ? 'No results' : `${results} result${results === 1 ? '' : 's'}`;
}

const CLEAR = 'Clear search';

/** Parts: control, results, clear, button, tip. Without a `label` the Field around it names the input. */
export function searchFieldTree({ label, placeholder, results, className }: Partial<SearchFieldOptions>, value?: string, name?: string): El {
  const named = label === undefined ? undefined : textOr(label, 'Search');
  return el('div', [['class', className ? `dodd-input dodd-search ${className}` : 'dodd-input dodd-search']], [
    iconTree('search'),
    el('input', [
      ['type', 'search'], ['class', 'dodd-focus'], ['data-part', 'control'], ['dir', 'auto'],
      // Never blank: the clear button shows while the placeholder does not (search-field.css), so it needs no script.
      ['placeholder', textOr(placeholder, named ?? 'Search')],
      ...(named === undefined ? [] : ([['aria-label', named]] as const)),
      // Last, where React writes them too.
      ...(name === undefined ? [] : ([['name', name]] as const)),
      ...(value === undefined ? [] : ([['value', value]] as const)),
    ]),
    // Always there, so that a new count is announced.
    el('span', [['data-part', 'results'], ['role', 'status']], resultWords(results)),
    el('span', [['data-part', 'clear']], [
      el('button', [['type', 'button'], ['class', 'dodd-focus'], ['data-part', 'button'], ['aria-label', CLEAR]], [iconTree('x')]),
      tipTree(CLEAR),
    ]),
  ]);
}

/** The search field as plain HTML for the View Kit. What typing and the `button` part do is the host's script; pair it with search-field.css, text-field.css and tooltip.css. */
export function searchFieldHtml({ value, name, ...options }: SearchFieldOptions & { value?: string; name?: string }): string {
  return toHtml(searchFieldTree(options, value, name));
}
