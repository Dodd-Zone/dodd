// Where what waits is decided: the one item in Review, or the list of its kind where there are several.

export function reviewHref(kind: "candidate" | "lesson" | "feedback", ids: readonly string[] = []): string {
  return `/review?${new URLSearchParams({ kind, ...(ids.length === 1 ? { item: `${kind}:${ids[0]}` } : {}) })}`;
}
