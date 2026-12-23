"use client";

import { useEffect, useRef, useState, type InputHTMLAttributes, type Ref } from "react";

/**
 * A text field saved on blur. It stays mounted while other fields save, so typing in it is never reset by
 * another field's save. Untouched (no edit since it got focus, compared in the saved form `normalize`
 * gives) it follows the saved value even while focused, and leaving it saves nothing, so it can never
 * write an old value over a newer one. An edit is saved on blur; once that save succeeds the field shows
 * the saved value. A failed or refused edit stays in the field until it saves or Escape puts back the
 * saved value; leaving the field again retries it. `onCommit` returns the save, or nothing to refuse.
 * Back takes the field away while it has the focus: that saves it, too.
 */
export function BlurInput({ value, normalize = (v: string) => v, onCommit, onRevert, onGone, onDraft, inputRef, onKeyDown, ...rest }: {
  value: string;
  normalize?: (v: string) => string;
  onCommit: (v: string) => Promise<boolean> | void;
  /** The field shows the saved value again (Escape, or left untouched). */
  onRevert?: () => void;
  /** The field left the form (a status that hides it, Done): whatever it held is gone. */
  onGone?: () => void;
  onDraft?: (v: string) => void;
  inputRef?: Ref<HTMLInputElement>;
} & Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "defaultValue" | "onChange" | "onBlur" | "onFocus">) {
  const [draft, setDraftState] = useState(value);
  const draftRef = useRef(value);
  const setDraft = (v: string) => {
    draftRef.current = v;
    setDraftState(v);
  };
  const [saved, setSaved] = useState(0);
  // The saved value when focus came in (null: not focused), and whether the text is an edit that did not save.
  const focusValue = useRef<string | null>(null);
  const failed = useRef(false);
  const gone = useRef(() => {});
  gone.current = () => {
    const at = focusValue.current;
    if (at !== null && normalize(draftRef.current) !== at) void onCommit(draftRef.current);
    onGone?.();
  };
  useEffect(() => () => gone.current(), []);
  useEffect(() => {
    const at = focusValue.current;
    const typed = normalize(draftRef.current);
    if (at === null) {
      if (!failed.current) setDraft(value);
    } else if (typed === at || typed === value) {
      focusValue.current = value;
      setDraft(value);
    }
  }, [value, saved]); // eslint-disable-line react-hooks/exhaustive-deps -- normalize is a pure helper
  return (
    <input
      {...rest}
      ref={inputRef}
      value={draft}
      onFocus={() => (focusValue.current = value)}
      onChange={(e) => {
        setDraft(e.target.value);
        onDraft?.(e.target.value);
      }}
      onBlur={(e) => {
        const at = focusValue.current;
        focusValue.current = null;
        const v = e.target.value;
        if (normalize(v) === at && !failed.current) {
          setDraft(value);
          return onRevert?.();
        }
        const run = onCommit(v);
        if (!run) failed.current = normalize(v) !== value;
        else
          void run.then((ok) => {
            failed.current = !ok;
            if (ok) setSaved((n) => n + 1);
          });
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && (draft !== value || failed.current)) {
          e.preventDefault();
          failed.current = false;
          setDraft(value);
          if (focusValue.current !== null) focusValue.current = value;
          onRevert?.();
          return;
        }
        onKeyDown?.(e);
      }}
    />
  );
}
