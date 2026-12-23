"use client";

// The first load of a ListPage whose rows stand in groups: the toolbar and the group headers are there already, each over rows without
// content, so nothing jumps when the rows come. ListPage's own skeleton has no headers. Nothing in it can be pressed or gets focus.

import { GroupHeader, RegisterToolbar, Skeleton, type RegisterToolbarProps, type SkeletonOptions } from "@dodd/ui";

export interface GroupedLoadingProps extends Pick<SkeletonOptions, "layout" | "note"> {
  /** As ListPage's: ["home", "homes"]. */
  noun: readonly [one: string, many: string];
  /** The headers that come, and about how many rows each has. */
  groups: readonly { id: string; label: string; rows: number }[];
  toolbar?: Pick<RegisterToolbarProps, "view" | "action" | "more">;
}

export function GroupedLoading({ noun: [, many], groups, toolbar, ...rows }: GroupedLoadingProps) {
  return (
    <div className="dodd-page">
      <div data-part="list">
        <RegisterToolbar label={`Filter ${many}`} {...toolbar} />
        <div data-part="rows">
          <span role="status" className="sr-only">Loading {many}</span>
          <div inert aria-hidden="true">
            {groups.map(({ id, label, rows: n }) => <GroupHeader key={id} label={label}><Skeleton label={label} rows={n} {...rows} /></GroupHeader>)}
          </div>
        </div>
      </div>
    </div>
  );
}
