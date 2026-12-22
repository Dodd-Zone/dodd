'use client';
import type { ReactElement } from 'react';
import { Options, type OptionsProps } from '../choice/Options.tsx';

export type ChoiceChipsProps = OptionsProps;

/** Choice chips: one of two to four short options, side by side. Style it with `choice-chips.css`. */
export function ChoiceChips({ className, ...props }: ChoiceChipsProps): ReactElement {
  return <Options component="ChoiceChips" className={className ? `dodd-chips ${className}` : 'dodd-chips'} option="dodd-chip" {...props} />;
}
