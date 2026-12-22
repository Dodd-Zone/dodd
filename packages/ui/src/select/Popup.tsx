import type { HTMLAttributes, ReactElement, RefObject } from 'react';
import { OutsideField } from '../field/Field.tsx';
import { Sheet, type SheetProps } from '../sheet/Sheet.tsx';

export interface PopupProps extends Omit<HTMLAttributes<HTMLElement>, 'title' | 'onCancel'>, Pick<SheetProps, 'title' | 'done' | 'actions' | 'start' | 'onClose'> {
  /** As a sheet, which shows itself. The box beside a control is shown by `usePopover`. */
  phone: boolean;
  popup: RefObject<HTMLElement | null>;
}

/** What an input opens: a box beside it, or the sheet of a phone. */
export function Popup({ phone, popup, title, done, actions, start, onClose, children, ...rest }: PopupProps): ReactElement {
  const own = {
    ...rest,
    ref: popup as RefObject<never>,
    className: 'dodd-options',
    'data-form': phone ? 'sheet' : 'list',
    // The control keeps the focus; only a text field inside takes it.
    onMouseDown: (e: { target: EventTarget; preventDefault: () => void }) => { if (!(e.target instanceof HTMLInputElement)) e.preventDefault(); },
  };
  return (
    <OutsideField>
      {phone
        ? <Sheet {...own} title={title} done={done} actions={actions} start={start} onClose={onClose}>{children}</Sheet>
        : <div {...own} popover="manual"><div data-part="box">{children}</div></div>}
    </OutsideField>
  );
}
