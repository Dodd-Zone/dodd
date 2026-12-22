'use client';
import { useEffect, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode, type RefObject } from 'react';
import { Button } from '../button/Button.tsx';
import { Disclosure } from '../disclosure/Disclosure.tsx';
import { slot, toReact } from '../react.ts';
import { refuseSecondPress } from '../second-press.ts';
import { usePressGuard } from '../use-press-guard.ts';
import { alertWords, inlineAlertTree, sourcesFold, type InlineAlertOptions } from './tree.ts';

export interface InlineAlertProps extends InlineAlertOptions<ReactNode> {
  /** Reads it again. The alert stays while the host sets `retrying`, and is announced again when that fails too. */
  onRetry?: () => void;
  retrying?: boolean;
  /** Moves focus to the alert when it appears: for an error that takes the place of a whole page. */
  takeFocus?: boolean;
  /** Gets focus when the alert goes away with focus in it, as after a retry that worked. It must be able to take focus. */
  focusAfter?: RefObject<HTMLElement | null>;
}

/** Inline alert: what is wrong and what to do about it. Style it with `inline-alert.css`, `disclosure.css`, `button.css` and `focus.css`. */
export function InlineAlert({ onRetry, retrying = false, takeFocus = false, focusAfter, text, sources, action, ...options }: InlineAlertProps): ReactElement {
  const root = useRef<HTMLDivElement>(null);
  const tooSoon = usePressGuard(String(retrying));
  const [seen, setSeen] = useState({ retrying, tries: 0 });
  if (seen.retrying !== retrying) setSeen({ retrying, tries: seen.tries + (retrying ? 0 : 1) });

  useEffect(() => {
    if (takeFocus) root.current?.focus();
  }, [takeFocus]);
  useLayoutEffect(() => {
    const alert = root.current;
    return () => {
      if (!alert?.contains(document.activeElement)) return;
      // Once the page has changed: what gets focus may only be there then.
      queueMicrotask(() => { if (!alert.isConnected) focusAfter?.current?.focus(); });
    };
  }, [focusAfter]);

  const fold = sourcesFold(sources);
  const retry = onRetry ? <Button busy={retrying} busyLabel="Retrying…" onClick={(e) => { if (tooSoon(e)) return; refuseSecondPress(e.nativeEvent); onRetry(); }}>Retry</Button> : null;
  const tree = inlineAlertTree({ ...options, text, sources, action: action || retry ? slot('action') : undefined }, { words: slot('words'), fold: fold && slot('fold') });
  return toReact(tree, {
    parts: { root: { ref: root, ...(takeFocus ? { tabIndex: -1 } : undefined) } },
    slots: {
      // A new element after each try, so that the same words are announced again.
      words: <span key={seen.tries} dir="auto">{alertWords(options.tone, text)}</span>,
      fold: fold ? <Disclosure label={fold.label} detail={fold.detail}>{toReact(fold.list, {}, 'list')}</Disclosure> : null,
      action: <>{action}{retry}</>,
    },
  });
}
