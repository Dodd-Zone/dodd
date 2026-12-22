import { useState } from 'react';

export interface OpenProps {
  /** Controlled: the host decides. */
  open?: boolean;
  /** Uncontrolled: open at first. Focus does not move for it. */
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
}

/** Open state that the host may control or leave to the component. */
export function useOpen({ open, defaultOpen = false, onOpenChange }: OpenProps): [boolean, (next: boolean) => void] {
  const [own, setOwn] = useState(defaultOpen);
  const set = (next: boolean) => {
    if (open === undefined) setOwn(next);
    onOpenChange?.(next);
  };
  return [open ?? own, set];
}
