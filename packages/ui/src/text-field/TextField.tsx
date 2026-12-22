'use client';
import type { ComponentPropsWithRef, ReactElement } from 'react';
import { useField } from '../field/Field.tsx';

interface Look {
  /** Keys, paths and other values that are read letter by letter. */
  mono?: boolean;
}

export interface TextFieldProps extends Look, Omit<ComponentPropsWithRef<'input'>, 'type' | 'size'> {
  type?: 'text' | 'email' | 'url' | 'tel' | 'number' | 'password';
}
export interface TextareaProps extends Look, ComponentPropsWithRef<'textarea'> {}

const look = (className?: string) => (className ? `dodd-input dodd-focus ${className}` : 'dodd-input dodd-focus');

/** Text field: one line of text. Every other prop goes to the `<input>`. Style it with `text-field.css` and `focus.css`. */
export function TextField({ type = 'text', mono, className, ...rest }: TextFieldProps): ReactElement {
  const names = useField('TextField', rest);
  return <input dir="auto" {...rest} {...names} type={type} className={look(className)} data-part="control" data-mono={mono || undefined} />;
}

/** Textarea: several lines; a longer text scrolls inside it. */
export function Textarea({ rows = 3, mono, className, ...rest }: TextareaProps): ReactElement {
  const names = useField('Textarea', rest);
  return <textarea dir="auto" {...rest} {...names} rows={rows} className={look(className)} data-part="control" data-mono={mono || undefined} />;
}
