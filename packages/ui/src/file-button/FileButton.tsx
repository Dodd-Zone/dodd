'use client';
import { useRef, type ReactElement } from 'react';
import { Button, type ButtonProps } from '../button/Button.tsx';

export type FileButtonProps = ButtonProps & {
  /** The types the file chooser offers, as `accept` of an input. The host still checks what it gets. */
  accept: string;
  /** Names the file input for assistive technology and tests. */
  inputLabel: string;
  onFile: (file: File) => void;
};

/** File button: a Button that opens the file chooser and hands over the one chosen file. The same file can be chosen again. Style it as the Button. */
export function FileButton({ accept, inputLabel, onFile, onClick, ...button }: FileButtonProps): ReactElement {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button {...(button as ButtonProps)} onClick={(e) => { onClick?.(e); input.current?.click(); }} />
      <input
        ref={input}
        type="file"
        accept={accept}
        aria-label={inputLabel}
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) onFile(file);
        }}
      />
    </>
  );
}
