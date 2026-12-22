import { el, toHtml, type El } from '../markup.ts';

export interface KeyOptions {
  /** The key of a task, project or mission: "META-65", "COIN". */
  value: string;
  className?: string;
}

export function keyTree({ value, className }: KeyOptions): El {
  return el('span', [['class', className ? `dodd-key ${className}` : 'dodd-key']], value.trim());
}

/** The key as plain HTML for the View Kit; pair it with key.css. */
export function keyHtml(options: KeyOptions): string {
  return toHtml(keyTree(options));
}
