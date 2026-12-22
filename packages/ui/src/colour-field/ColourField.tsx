'use client';
import type { ReactElement } from 'react';
import { TypedField, type TypedValueProps } from '../typed-field/TypedField.tsx';

export interface ColourFieldProps extends TypedValueProps {}

/** A typed colour as "#3DDC97", or `null`. Reads it without the # too, and the short form "#3d9". */
export function parseColour(text: string): string | null {
  const found = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text.trim());
  if (!found) return null;
  const digits = found[1].length === 3 ? found[1].replace(/./g, '$&$&') : found[1];
  return `#${digits.toUpperCase()}`;
}

/**
 * Colour field: a colour as "#3DDC97", with a sample of it. `className` goes to the wrapper, every other prop to the `<input>`. Style it
 * with `colour-field.css`, `typed-field.css` and the CSS of Combobox.
 */
export function ColourField({ className, ...rest }: ColourFieldProps): ReactElement {
  return (
    <TypedField
      component="ColourField"
      placeholder="#RRGGBB"
      {...rest}
      className={className ? `dodd-colour-field ${className}` : 'dodd-colour-field'}
      mono
      parse={parseColour}
      show={(value) => parseColour(value) ?? value}
      unreadable="Not a colour, use #RRGGBB"
      lead={(draft) => <span data-part="sample" aria-hidden="true" style={{ backgroundColor: draft || undefined }} />}
    />
  );
}
