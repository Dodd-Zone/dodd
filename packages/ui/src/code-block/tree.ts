import { copyButtonTree } from '../copy/tree.ts';
import { el, toHtml, type El } from '../markup.ts';
import { textOf } from '../text.ts';

export interface CodeBlockOptions {
  /** The code, to the letter: it is shown and copied as it is. `null` could not be read, which is not the same as empty. */
  code: string | null | undefined;
  /** What it is: usually the path of its file. */
  name?: string | null;
  /** Line numbers. By default where there is more than one line. */
  numbers?: boolean;
  className?: string;
}

/** Draws a line another way, as a search that marks its hits does. Its text has to stay the same. */
export type DrawLine = (line: string, index: number) => readonly El[];

const LINE = /\r\n|\n|\r/;

/** Parts: header, name, code, line, none. `copy` is the button of the header. */
export function codeBlockTree({ code, name, numbers, className }: CodeBlockOptions, copy: (value: string, label: string) => El = (value, label) => copyButtonTree({ value, label, words: 'Copy' }), draw?: DrawLine): El {
  const title = textOf(name);
  const known = typeof code === 'string';
  const lines = known ? code.split(LINE) : [];
  if (lines.length > 1 && lines.at(-1) === '') lines.pop(); // the end of the last line is no line of its own
  const some = known && code !== '';
  const counted = numbers ?? lines.length > 1;
  return el('div', [['class', className ? `dodd-code ${className}` : 'dodd-code']], [
    el('div', [['data-part', 'header']], [
      // A path reads from left to right, also beside a right-to-left page.
      el('span', [['data-part', 'name'], ['dir', 'ltr']], title || 'Code'),
      ...(some ? [copy(code, title ? `Copy ${title}` : 'Copy code')] : []),
    ]),
    some
      ? el('pre', [['class', 'dodd-focus'], ['data-part', 'code'], ['dir', 'ltr'], ['role', 'group'], ['aria-label', title || 'Code'], ['tabindex', '0'], ...(counted ? [['data-numbers', ''], ['style', `--_digits:${String(lines.length).length}`]] as const : [])], [
          el('code', [], lines.map((line, i) => {
            const end = i < lines.length - 1 ? '\n' : '';
            return el('span', [['data-part', 'line']], draw ? [...draw(line, i), el('span', [], end)] : line + end);
          })),
        ])
      : el('p', [['data-part', 'none']], known ? 'This file is empty.' : 'This code could not be read.'),
  ]);
}

/** The code block as plain HTML for the View Kit; pair it with code-block.css, copy.css, tooltip.css and focus.css. The press of its button is the host's to handle. */
export function codeBlockHtml(options: CodeBlockOptions): string {
  return toHtml(codeBlockTree(options));
}
