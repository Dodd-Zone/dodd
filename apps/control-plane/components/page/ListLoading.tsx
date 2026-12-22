"use client";

import { RegisterToolbar, SearchField, Skeleton, type SkeletonOptions } from "@dodd/ui";

/** A list page while it is read for the first time: its toolbar and rows without content, where the real ones come. For a page's loading.tsx. */
export function ListLoading({ label, ...rows }: SkeletonOptions) {
  return (
    <div className="dodd-page">
      <div data-part="list">
        <RegisterToolbar label="Filters" search={<SearchField label="Search" placeholder="Search" disabled />} />
        <Skeleton label={label} {...rows} />
      </div>
    </div>
  );
}
