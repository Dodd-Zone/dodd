import { el, toHtml, type El } from '../markup.ts';
import { NO_TEXT, textOf } from '../text.ts';

export interface KeyOptions {
  /** The key of a task, project or mission: "META-65", "COIN". Missing: "–". */
  value: string | number | null | undefined;
  className?: string;
}

export function keyTree({ value, className }: KeyOptions): El {
  return el('span', [['class', className ? `dodd-key ${className}` : 'dodd-key']], textOf(value) || NO_TEXT);
}

/** The key as plain HTML for the View Kit; pair it with key.css. */
export function keyHtml(options: KeyOptions): string {
  return toHtml(keyTree(options));
}
