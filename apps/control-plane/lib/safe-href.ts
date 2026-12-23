// A link taken from an external record (an Inbound row's url). Only plain http(s) addresses without spaces or
// control characters are links; anything else (javascript:, data:, a relative or protocol-relative address) is
// not drawn as one. The table cells a package supplies are checked by the schema in lib/dashboard-table.ts;
// this is the same rule, narrowed to external addresses, for the fields that bypass that schema.

/** A text cut at its web addresses: every second part is one. A Markdown link becomes its words and its address, so nothing hides where it leads. A pair of
 *  parentheses belongs to an address; one that closes what stands around it doesn't. */
export const cutAtAddresses = (text: string): string[] => text.replace(/\[([^\][\n]+)\]\((https?:\/\/(?:[^\s()]|\([^\s()]*\))+)\)/gi, "$1 ($2)")
  .split(/(https?:\/\/(?:[^\s<>"'()\\]|\([^\s<>"'()\\]*\))*(?:[^\s<>"'()\\.,;:!?]|\([^\s<>"'()\\]*\)))/i);

export function safeExternalHref(url: unknown): string | null {
  if (typeof url !== "string") return null;
  if (!/^https?:\/\/[^\s\\]+$/i.test(url) || /[\u0000-\u001f\u007f]/.test(url)) return null;
  return url;
}
