"use client";

// Inbound mounts package-supplied tables.

import type { ReactNode } from "react";
import { ProviderTable } from "./ProviderTable";

import { type Column } from "@/components/primitives/table";
import { Text } from "@/components/primitives/text";
import type { InboundRow } from "@/lib/data/inbound";
import type { SourceTab } from "@/components/inbound/sources";

/** What every per-source table accepts from the page around it: an extra
 *  trailing column (the archive control) and a per-row state for styling. */
export interface TableExtras {
  extra?: Column<InboundRow>[];
  rowState?: (r: InboundRow) => string | undefined;
  /** Actions at the foot of an open row's inspector (archive, open in Review). */
  inspectorActions?: (r: InboundRow) => ReactNode;
  /** The search box, first in the toolbar. */
  search?: ReactNode;
  /** Controls placed after the source's filters, at the right edge (the Archived switch). */
  filterTail?: ReactNode;
}

export function SourceTable({
  rows,
  tab,
  filter,
  extras = {},
}: {
  rows: InboundRow[];
  tab: SourceTab;
  filter: string;
  extras?: TableExtras;
}) {
  // The renderer comes from the source's declaration (lib/inbound-registry.ts),
  // which has already rejected unknown names.
  switch (tab.renderer) {
    case "provider":
    case "github":
      return <ProviderTable rows={rows} tab={tab} filter={filter} extras={extras} />;
    default:
      return <Text role="meta" tone="danger">No table named &apos;{tab.renderer}&apos;.</Text>;
  }
}
