// One step through redirect rules, with Next's own matcher and destination builder, as its router takes it.
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { getPathMatch } = require("next/dist/shared/lib/router/utils/path-match");
const { matchHas, prepareDestination } = require("next/dist/shared/lib/router/utils/prepare-destination");

export type Rule = { source: string; destination: string; permanent: boolean; has?: { type: string; key: string; value?: string }[] };

/** The new address, or null where no rule holds. */
export function step(rules: Rule[], address: string): string | null {
  const url = new URL(address, "http://dodd.invalid");
  const query = Object.fromEntries(url.searchParams);
  for (const r of rules) {
    let params = getPathMatch(r.source, { strict: true, removeUnnamedParams: true, sensitive: false })(url.pathname);
    if (params && r.has) {
      const found = matchHas({ headers: {} }, query, r.has);
      params = found && { ...params, ...found };
    }
    if (!params) continue;
    const { parsedDestination: d } = prepareDestination({ appendParamsToQuery: false, destination: r.destination, params, query });
    const q = new URLSearchParams(d.query as Record<string, string>).toString();
    return d.pathname + (q ? `?${q}` : "") + (d.hash ?? "");
  }
  return null;
}
