'use client';
import type { ReactElement } from 'react';
import { Sheet, type SheetProps } from '../sheet/Sheet.tsx';

export type DialogProps = Omit<SheetProps, 'cross' | 'done'>;

/**
 * Dialog: a modal for one task, in the middle of a wide window and at the lower edge of a phone. It is a `Sheet` with a cross: Escape, Back,
 * the cross and a press beside it call `onClose`, and it is open as long as it is rendered. Style it with `sheet.css`, `dialog.css`,
 * `button.css` and `tooltip.css`.
 */
export function Dialog({ className, ...props }: DialogProps): ReactElement {
  return <Sheet aria-modal="true" {...props} cross done="Close" className={className ? `dodd-dialog ${className}` : 'dodd-dialog'} />;
}
