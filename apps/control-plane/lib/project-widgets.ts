// The feeds a project's Overview widgets name, each once.

export function widgetFeeds(widgets: readonly { source: unknown }[] | undefined): string[] {
  const names = (widgets ?? []).map((w) => (w.source as { feed?: unknown } | null)?.feed);
  return [...new Set(names.filter((n): n is string => typeof n === "string"))];
}
