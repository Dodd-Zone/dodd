"use client";

// Read mode or the form, and where keyboard focus goes on the switch.

import { useEffect, useRef, useState } from "react";

export function useEditMode(dirty: boolean) {
  // Read mode first, unless an unsent notes draft is waiting in the form.
  const [editing, setEditing] = useState(dirty);
  const openedForDraft = useRef(dirty); // the form opened only because a stored draft was waiting
  const editButtonRef = useRef<HTMLButtonElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  // Keyboard focus follows the switch: to the title in the form, back to Edit after Done.
  const wasEditing = useRef(editing);
  useEffect(() => {
    if (editing && !wasEditing.current) titleRef.current?.focus();
    if (!editing && wasEditing.current) editButtonRef.current?.focus();
    wasEditing.current = editing;
  }, [editing]);
  return { editing, setEditing, openedForDraft, editButtonRef, titleRef };
}

export type EditMode = ReturnType<typeof useEditMode>;
