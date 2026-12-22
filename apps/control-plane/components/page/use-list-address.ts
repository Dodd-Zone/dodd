"use client";

import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { readFilters, writeFilters } from "@/lib/filter-params";
import { specOf, type ListFields, type ListValues } from "@/lib/pages/list-spec";

/**
 * The values of a list's fields, kept in the address without a history entry, so Back leaves the page. A `fixed` one is held at
 * its value and is not in the address. The search keeps what was typed until the address has caught up: Next hands a
 * change back a moment later, and a box bound to that would lose letters. Until the choices are `known`, a value from the
 * address stands as it is: whether the project of a link exists is not known before the rows are read.
 */
export function useListAddress<R>(fields: ListFields<R>, fixed: Record<string, string>, known: boolean) {
  const spec = specOf(Object.fromEntries(Object.entries(fields).filter(([name]) => !(name in fixed))));
  const query = useSearchParams();
  const address: ListValues = readFilters(spec, query);
  if (!known) for (const [name, param] of Object.entries(spec)) address[name] = (param.kind === "many" ? query.get(name)?.split(",") : query.get(name)) ?? address[name]!;
  const [typed, setTyped] = useState<ListValues>({});
  if (Object.entries(typed).some(([name, value]) => address[name] === value)) setTyped({});
  const set = (patch: ListValues) => {
    const words = Object.entries(patch).filter(([name]) => fields[name]?.kind === "search").map(([name, value]) => [name, String(value).trim() ? value : ""]);
    if (words.length) setTyped(Object.fromEntries(words));
    // Only what changed: the others may have choices that are not known yet.
    writeFilters(Object.fromEntries(Object.entries(spec).filter(([name]) => name in patch)), patch as Record<string, string>);
  };
  return { values: { ...address, ...typed, ...fixed } as ListValues, set };
}
