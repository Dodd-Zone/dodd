// The Library Health page's old tabs, which became pages of their own (core 0.11.0):
// /library/health?tab=next is /library/next, ?tab=knowledge /library/health#health-knowledge and
// ?tab=install /status. Pure, so the redirect is testable without rendering the page
// (scripts/old-urls.selftest.ts).

const MOVED: Record<string, string> = { next: "/library/next", knowledge: "/library/health#health-knowledge", install: "/status" };

/** Where an old Health tab lives now, or null when `tab` is not one of them (the page stays on Health). */
export function legacyHealthTarget(tab: string | string[] | undefined): string | null {
  const first = Array.isArray(tab) ? tab[0] : tab;
  return first && Object.hasOwn(MOVED, first) ? MOVED[first] : null;
}
