import { el, toHtml, type El } from '../markup.ts';
import { glyphTree } from '../status/glyphs.ts';
import { NO_TEXT, textOf } from '../text.ts';

export interface StepsOptions {
  /** What the stages belong to, for assistive technology: "Release checkpoints". */
  label: string;
  /** The stages, in order. */
  steps: readonly string[];
  /** The index of the current one. The number of stages means all are done; -1 or null, not started. Any other value marks no stage as done. */
  current: number | null | undefined;
  className?: string;
}

/** Parts: step, glyph, name, spoken (for assistive technology). */
export function stepsTree({ label, steps, current, className }: StepsOptions): El {
  const at = typeof current === 'number' && Number.isInteger(current) && current <= steps.length ? current : -1;
  return el('ol', [['class', className ? `dodd-steps ${className}` : 'dodd-steps'], ['role', 'list'], ['aria-label', textOf(label) || NO_TEXT]], steps.map((name, i) => {
    const state = i < at ? 'done' : i === at ? 'current' : 'upcoming';
    return el('li', [['data-part', 'step'], ['data-state', state], ...(state === 'current' ? ([['aria-current', 'step']] as const) : [])], [
      ...(state === 'upcoming' ? [] : [el('span', [['data-part', 'glyph'], ['aria-hidden', 'true']], [glyphTree(state === 'done' ? 'done' : 'running')])]),
      el('span', [['data-part', 'name']], textOf(name) || NO_TEXT),
      ...(state === 'done' ? [el('span', [['data-part', 'spoken']], 'done')] : []),
    ]);
  }));
}

/** The steps as plain HTML for the View Kit; pair it with steps.css. */
export function stepsHtml(options: StepsOptions): string {
  return toHtml(stepsTree(options));
}
