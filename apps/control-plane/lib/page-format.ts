// Pure formatting helpers shared by the Phase-4b pages (Overview / Inbound /
// Sessions). No React / no DOM — unit-testable and reusable. Ports the inline
// helpers the old vanilla pages duplicated (page-overview.js / page-sessions.js)
// so the React pages format ages, tokens, cost, and durations identically.

/** Token count -> "1.2M" / "34K" / "812". */
export function formatTokens(n: number | null | undefined): string {
  if (!n) return "0";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}K`;
  return String(n);
}

/** Join messages into one sentence part: each loses its own closing period, so the sentence's final "." is the only one ("a; b" + "."). */
export function joinMessages(items: readonly string[], separator = "; "): string {
  return items.map((m) => m.trim().replace(/[.\s]+$/, "")).join(separator);
}
