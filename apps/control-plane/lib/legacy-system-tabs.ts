// Old System addresses. Activity was a System tab (/system?tab=activity) in
// v0.50-v0.52; it is Activity > Feed (/activity) now (Q90). Bookmarks and
// notes hold the old address, so it redirects with the feed's own query
// (?days=, ?area=). Pure, so scripts/old-urls.selftest.ts pins it.

type Params = Record<string, string | string[] | undefined>;

/** Where an old /system address goes, or null to stay on System > Jobs. */
export function systemTabRedirect(sp: Params): string | null {
  if (sp.tab !== "activity") return null;
  const q = new URLSearchParams();
  for (const k of ["days", "area"]) {
    const v = sp[k];
    if (typeof v === "string") q.set(k, v);
  }
  return q.size ? `/activity?${q}` : "/activity";
}
