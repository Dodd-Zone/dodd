"use client";

// What could not be read, above the tasks.

import { SkippedNotes } from "@/components/inbox/SkippedNotes";
import { Icon } from "@/components/ui/Icon";
import type { TasksPageData } from "@/components/tasks/TasksView";

export function TasksNotices({ data }: { data: TasksPageData }) {
  return (
    <>
      <SkippedNotes skipped={data.inboxSkipped} />
      {data.identityError ? (
        <div className="tk-error" role="alert">
          <Icon name="warning" size={14} />
          {data.identityError}
        </div>
      ) : null}
      {data.settingsError && data.settingsError !== data.identityError ? (
        <div className="tk-error" role="alert">
          <Icon name="warning" size={14} />
          content/tasks/settings.yaml is ignored (the built-in statuses and priorities are used): {data.settingsError}
        </div>
      ) : null}
    </>
  );
}
