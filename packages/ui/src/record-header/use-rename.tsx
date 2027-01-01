import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactElement } from 'react';
import { textOf, textOr } from '../text.ts';
import { useLostFocus } from '../use-lost-focus.ts';
import { useSavedWords } from '../use-saved-words.ts';

export interface RenameProps {
  /** Makes the title a button that turns into a field. Gets the new title, in one line and never blank; also one that is still being typed when the record changes or the header goes away, so save it for the record it was given with. */
  onRename?: (title: string) => void;
  /** The new title is being saved. The field stays until this ends, or until `title` is the new one. */
  renaming?: boolean;
  /** "Could not save the title: the file is locked". What was typed stays. Take it away when the next try begins, and pass it, like `renaming`, only for the record it is about: a save can fail after another record has come. */
  renameError?: string | null;
  /** Told the typed title while it can't be saved or its save has failed, and null once that is over: the host asks before another record or a closing takes it away. */
  onHeld?: (title: string | null) => void;
}

/** As high as its text, in the width that it has. */
const fit = (field: HTMLTextAreaElement) => {
  field.style.height = 'auto';
  field.style.height = `${field.scrollHeight + field.offsetHeight - field.clientHeight}px`;
};

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

/** The title of a record that can be renamed in place, and what went wrong with it. `record` changing closes an open field, and what was typed goes to the record that it was typed for. */
export function useRename({ title, record, blank, onRename, renaming = false, renameError, onHeld }: RenameProps & { title: unknown; record: unknown; blank: string }): { title: ReactElement; error: ReactElement } | undefined {
  const [edit, setEdit] = useState<{ record: unknown; before: string; text: string; saving: boolean; kept?: boolean } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const sent = useRef<string | null>(null);
  const sentFor = useRef<unknown>(null);
  const leave = useRef<(() => void) | null>(null);
  const keepFocus = useLostFocus(() => button.current);
  const id = useId();
  const failed = textOf(renameError);
  const now = textOf(title);
  // A save that was on its way when the record stopped taking titles has not ended well: nothing says that it has.
  const going = renaming || (!onRename && edit?.saving === true);
  const said = useSavedWords(going ? 'saving' : failed ? 'failed' : 'idle', renaming && sent.current !== null && sentFor.current === record ? `Title: ${sent.current}` : null, record);

  if (edit && edit.record !== record) setEdit(null);
  // Only while the title can be saved: else `renaming` and `renameError` say nothing about it, and the field stays with what was typed.
  else if (edit && onRename && edit.saving !== renaming) setEdit(renaming || failed ? { ...edit, saving: renaming } : null);
  else if (edit && !failed && sent.current !== null && sent.current === now) setEdit(null);

  const typed = oneLine(edit?.text ?? '');
  // Once a title is held, the record may have got another one meanwhile: then the one from before the editing is a new title, too.
  const changed = edit !== null && typed !== '' && typed !== (edit.kept ? oneLine(now) : edit.before);
  // A title that could not be saved, because the record took none when it was typed or because the save failed, goes only by Enter from then on:
  // a question about leaving may be open, and what "Discard changes" drops must not be saved on the way out. It stays so until it is saved, set
  // back or discarded, so a refused Enter leaves it held. An error from before this editing (nothing sent yet) says nothing about it.
  const refused = failed !== '' && !renaming && !edit?.saving && sent.current !== null;
  if (changed && (!onRename || refused) && !edit.kept) setEdit({ ...edit, kept: true });
  // Not where the record has that title by now (`changed`): the answer was lost, not the title.
  const held = changed && (!onRename || (edit.kept === true && !renaming));
  const note = !onRename ? "The title can't be changed now. What you typed stays here." : held ? 'Only Enter saves this title now.' : null;
  useEffect(() => {
    if (!held) return;
    onHeld?.(typed);
    return () => onHeld?.(null);
  }, [held, typed, onHeld]);

  const open = edit !== null;
  const text = edit?.text ?? '';
  useLayoutEffect(() => {
    if (!open) return;
    field.current?.focus();
    field.current?.select();
  }, [open]);
  useLayoutEffect(() => { if (field.current) fit(field.current); }, [open, text]);
  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    let width = el.offsetWidth;
    const sizes = new ResizeObserver(() => {
      if (el.offsetWidth === width) return; // only its height, by us
      width = el.offsetWidth;
      fit(el);
    });
    sizes.observe(el);
    return () => sizes.disconnect();
  }, [open]);
  // A press on another row takes the focus out of the field, and that saves. Back, and a record that comes by itself, do the same here: the host's function is still the one of the record that goes.
  useLayoutEffect(() => { leave.current = edit && onRename ? () => save(false) : null; });
  useLayoutEffect(() => () => leave.current?.(), [record]);

  const begin = () => {
    sent.current = null; // or the title that was saved last would close the field at once
    setEdit({ record, before: oneLine(now), text: now, saving: renaming });
  };
  /** `again` sends a title once more that could not be saved. */
  const save = (again: boolean) => {
    const next = oneLine(text);
    if (renaming || (!again && next === sent.current)) return;
    // Nothing was typed: the record may have got another title meanwhile, and the old one must not come back.
    if (!next || next === oneLine(now) || (!edit?.kept && next === edit?.before)) return setEdit(null);
    if (!onRename || (!again && edit?.kept)) return; // it can't be saved now, or could not: what was typed stays
    sent.current = next;
    sentFor.current = record;
    onRename(next);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return;
    // Handled here: the panel around it must not close on the same key.
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Enter') save(true);
    else if (!renaming) {
      leave.current = null;
      setEdit(null);
    }
  };
  // An open field stays also where the record can't be renamed for a moment (its file can't be read, an agent has it): a field that is taken
  // away and drawn again has lost the focus, and what is typed next goes to the page's keys.
  if (!onRename && !edit) return undefined;
  // Under the title, not in its heading: what went wrong, and the line that says it has worked.
  const error = (
    <>
      {failed ? <p data-part="error" id={`${id}-error`} role="alert" dir="auto">{failed}</p> : null}
      {edit && note ? <p data-part="held" id={`${id}-held`} role="status">{note}</p> : null}
      <span data-part="spoken" role="status">{said}</span>
    </>
  );
  if (!edit) {
    return {
      error,
      title: (
        <span data-part="edit" {...keepFocus}>
          <button ref={button} type="button" className="dodd-focus" data-part="rename" aria-describedby={`${id}-hint`} onClick={begin}>
            <span data-part="name" dir="auto">{textOr(title, blank)}</span>
          </button>
          <span id={`${id}-hint`} hidden>Edit the title</span>
        </span>
      ),
    };
  }
  return {
    error,
    title: (
      <span data-part="edit" {...keepFocus}>
        <textarea
          // A wide header makes room for as many letters as `cols` says, and without it for 20.
          ref={field} rows={1} cols={Math.max(20, text.length)} dir="auto" className="dodd-input dodd-focus" data-part="field" aria-label="Title" value={text} readOnly={renaming}
          aria-busy={renaming || undefined} aria-invalid={failed ? true : undefined} aria-describedby={[failed && `${id}-error`, note && `${id}-held`].filter(Boolean).join(' ') || undefined}
          onChange={(e) => setEdit({ ...edit, text: e.target.value })} onKeyDown={onKeyDown}
          // Not when the whole window loses focus: the field still has it then.
          onBlur={(e) => { if (document.activeElement !== e.target) save(false); }}
        />
      </span>
    ),
  };
}
