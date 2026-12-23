"use client";

// The checklist in the notes; a tick rewrites its line and saves.

import { checklistOf } from "@dodd/tasks/derive";
import { checklistItemsOf, toggleChecklist } from "@/components/tasks/writes/task-checklist";

export function TaskChecklist({ body, setNotes, saveBody }: { body: string; setNotes: (text: string) => void; saveBody: (text: string) => Promise<boolean> }) {
  const cl = checklistOf(body);
  const checklistItems = checklistItemsOf(body);
  return (
    checklistItems.length ? (
      <div className="tk-checklist">
        <div className="tk-field-label">Checklist {cl.done}/{cl.total}</div>
        {checklistItems.map((c, i) => (
          <label key={i} className="tk-check">
            <input
              type="checkbox"
              checked={c.done}
              onChange={() => {
                const next = toggleChecklist(body, i);
                setNotes(next);
                void saveBody(next);
              }}
            />
            <span>{c.text}</span>
          </label>
        ))}
      </div>
    ) : null
  );
}
