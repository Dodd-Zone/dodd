import { buttonTree } from '../button/tree.ts';
import { el, toHtml, type El } from '../markup.ts';
import { textOf, textOr } from '../text.ts';

export interface EmptyStateOptions {
  /** One sentence: what is not there, or why. "No tasks match these filters", "No reports yet". */
  text: string | null | undefined;
  className?: string;
}

/** Parts: text, action. */
export function emptyStateTree({ text, className }: EmptyStateOptions, action?: El): El {
  return el('div', [['class', className ? `dodd-empty ${className}` : 'dodd-empty']], [
    el('p', [['data-part', 'text'], ['dir', 'auto']], textOr(text, 'Nothing to show')),
    ...(action ? [el('div', [['data-part', 'action']], [action])] : []),
  ]);
}

/** An empty state as plain HTML for the View Kit; `action` is the text of its button, whose press is the host's script. Pair it with empty-state.css, button.css and focus.css. */
export function emptyStateHtml({ action, ...options }: EmptyStateOptions & { action?: string }): string {
  return toHtml(emptyStateTree(options, textOf(action) ? buttonTree(textOf(action)) : undefined));
}
