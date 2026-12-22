import { useEffect, useRef, useState } from 'react';
import type { CopyResult, CopyState } from './tree.ts';

/** How long the result stays: a failure longer, because it needs reading. */
const SHOWN_MS = { copied: 2000, failed: 5000 } as const;

export interface CopyEvents {
  /** Writes the text; a rejection is shown as "Copy failed". Default: the browser's clipboard. A sandboxed app passes its bridge. */
  write?: (text: string) => void | Promise<void>;
  onResult?: (result: CopyResult) => void;
}

/** Copies `value` and holds the result for a moment. A newer press or value makes an older result void. */
export function useCopy(value: string, { write = (text) => navigator.clipboard.writeText(text), onResult }: CopyEvents = {}) {
  const [state, setState] = useState<CopyState>('idle');
  const run = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    setState('idle');
    return () => {
      run.current += 1;
      clearTimeout(timer.current);
    };
  }, [value]);
  const copy = async () => {
    const mine = (run.current += 1);
    clearTimeout(timer.current);
    setState('idle');
    let result: CopyResult = 'copied';
    try {
      await write(value);
    } catch {
      result = 'failed';
    }
    if (mine !== run.current) return;
    setState(result);
    timer.current = setTimeout(() => setState('idle'), SHOWN_MS[result]);
    onResult?.(result);
  };
  return { state, copy };
}
