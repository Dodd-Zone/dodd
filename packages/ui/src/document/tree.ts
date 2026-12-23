import { disclosureTree } from '../disclosure/tree.ts';
import { el, toHtml, type El } from '../markup.ts';
import { NO_TEXT, textOf, textOr } from '../text.ts';
import { textLinkTree } from '../text-link/tree.ts';
import { valueWords } from './fields.ts';
import { holdPictures } from './hold.ts';

declare const cleaned: unique symbol;
/** HTML that the host has cleaned. The type is the only proof: nothing here can tell, or make it so. */
export type CleanHtml = string & { readonly [cleaned]: true };
/**
 * The host's word that this HTML is safe to put into a page: made by its Markdown renderer, without scripts, handlers, styles, SVG or
 * frames of the author. It checks nothing and changes nothing. Never call it on Markdown or on HTML as it was written.
 */
export const asCleanHtml = (html: string): CleanHtml => html as CleanHtml;

export interface DocumentField {
  name: string | null | undefined;
  /** As the file's YAML gives it: also a list, yes or no, or a date. They are shown in words. */
  value: unknown;
}
export interface DocumentOptions {
  /** The document as cleaned HTML, never Markdown, from the one function of the host that makes it. `null` could not be read, which is not the same as empty. */
  html: CleanHtml | null | undefined;
  /** What an `h1` counts as for a screen reader: with 2, below the title of a page, an `h1` counts as 2, an `h2` as 3, and so on to 6. Their look stays. */
  headingLevel?: 2 | 3 | 4 | 5 | 6;
  /** What the file says about itself (its frontmatter), in a fold above the text. */
  fields?: readonly DocumentField[] | null;
  /** Where it comes from, at its end: a path, and a link when the host has a page for it. */
  source?: { path: string; href?: string } | null;
  className?: string;
}

/** The inside of the text. Blank HTML says so, and so does a document that could not be read. */
export function documentText(html: DocumentOptions['html'], headingLevel?: DocumentOptions['headingLevel']): string {
  if (headingLevel !== undefined && ![2, 3, 4, 5, 6].includes(headingLevel)) throw new Error(`unknown heading level: ${String(headingLevel)}`);
  return typeof html === 'string' && html.trim() ? holdPictures(html, headingLevel) : `<p data-part="empty">${typeof html === 'string' ? 'This document is empty.' : 'This document could not be read.'}</p>`;
}

/** Parts: fields, field, text, table, empty, source, path. The text itself is put in by its host. */
export function documentTree({ fields, source, className }: Omit<DocumentOptions, 'html' | 'headingLevel'>): El {
  const path = textOf(source?.path);
  return el('article', [['class', className ? `dodd-document ${className}` : 'dodd-document']], [
    ...(fields?.length ? [disclosureTree({ label: 'Details', detail: `${fields.length} field${fields.length === 1 ? '' : 's'}` }, [
      el('dl', [['data-part', 'fields']], fields.map((field) => el('div', [['data-part', 'field']], [
        el('dt', [['dir', 'auto']], textOr(field?.name, 'Unnamed field')),
        el('dd', [['dir', 'auto']], valueWords(field?.value) || NO_TEXT),
      ]))),
    ], false)] : []),
    el('div', [['data-part', 'text']]),
    ...(path ? [el('div', [['data-part', 'source']], [
      el('span', [], 'Source'),
      el('span', [['data-part', 'path']], source?.href ? [textLinkTree({ href: source.href, label: path, kind: 'page' })] : path),
    ])] : []),
  ]);
}

const TEXT = '<div data-part="text"></div>';
/** The document as plain HTML for the View Kit; pair it with document.css, disclosure.css, text-link.css, button.css and focus.css, and call `watchDocument` on its element, or its pictures stay unloaded. */
export function documentHtml({ html, headingLevel, ...options }: DocumentOptions): string {
  const [before, after] = toHtml(documentTree(options)).split(TEXT);
  return `${before}<div data-part="text">${documentText(html, headingLevel)}</div>${after}`;
}
