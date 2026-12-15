// A link taken from an external record (an Inbound row's url). Only plain http(s) addresses without spaces or
// control characters are links; anything else (javascript:, data:, a relative or protocol-relative address) is
// not drawn as one. The table cells a package supplies are checked by the schema in lib/dashboard-table.ts;
// this is the same rule, narrowed to external addresses, for the fields that bypass that schema.

export function safeExternalHref(url: unknown): string | null {
  if (typeof url !== "string") return null;
  if (!/^https?:\/\/[^\s\\]+$/i.test(url) || /[\u0000-\u001f\u007f]/.test(url)) return null;
  return url;
}
