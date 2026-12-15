// The Inbound contract shared by the dashboard host, the Review projection and
// provider packs: the identity of a row and of a decision request, who owns
// which file, the saved-link form, and the recheck an outward action must pass.
//
// Pure: no Node built-ins, no filesystem, no network, no dashboard imports, so client code and
// bundles may import it (the path and existence helpers are in inbound-state.mjs). A provider pack
// may import it or copy the rules; the selftest and the docs
// (docs/modules-and-packs.md, "Inbound identity and actions") pin them.
// Selftest: node packages/core-lib/src/inbound-contract.selftest.mjs


/** The page whose saved links must keep working, whatever route later hosts it. */
export const INBOUND_ROUTE = "/inbound";

/** Longest row key the archive accepts (apps/control-plane/app/api/inbound/archive). */
export const MAX_ROW_KEY = 500;

/** Host-owned state, relative to the workspace state root (.dodd). A pack never writes it. state-layout.mjs lists
 *  it as the legacy inbound/ entry (proposed target packs/inbound/); nothing here moves it. */
export const HOST_STATE_FILES = Object.freeze(["inbound/archive.json"]);

const SOURCE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const KIND = /^[a-z][a-z0-9-]{0,39}$/;
const CONTROL = /[\u0000-\u001f\u007f]/;

// ---------------------------------------------------------------- identity

/** The stable ID of one Inbound row: "<source id>:<provider row key>". It is also
 *  the archive key, so a row archived before this contract keeps its entry. */
export function inboundItemId(source, key) {
  if (typeof source !== "string" || !SOURCE_ID.test(source)) throw new TypeError(`Inbound source id '${String(source)}' is not valid.`);
  if (typeof key !== "string" || !key || key.length > MAX_ROW_KEY || CONTROL.test(key)) throw new TypeError("Inbound row key must be 1 to 500 characters with no control characters.");
  return `${source}:${key}`;
}

/** Split an item ID at its first ":" (a source id never has one; a row key may). */
export function parseInboundItemId(id) {
  if (typeof id !== "string") return null;
  const at = id.indexOf(":");
  if (at < 1) return null;
  try {
    inboundItemId(id.slice(0, at), id.slice(at + 1));
  } catch {
    return null;
  }
  return { source: id.slice(0, at), key: id.slice(at + 1) };
}

const DECISION_PREFIX = "inbound:";

/** The Review key of a decision request: one record, the same identity as its Inbound row. */
export function inboundDecisionId(source, key) {
  return DECISION_PREFIX + inboundItemId(source, key);
}

/** The Inbound item a Review key points at, or null when the key is not an Inbound decision. */
export function parseInboundDecisionId(id) {
  return typeof id === "string" && id.startsWith(DECISION_PREFIX) ? parseInboundItemId(id.slice(DECISION_PREFIX.length)) : null;
}

/**
 * Whether a provider row is an explicit request for the user's decision. A row
 * says so with `decision: { kind, label? }`; anything else, including a row from
 * a provider that predates this field, is routine and belongs to Inbound only.
 * A malformed `decision` is ignored the same way, so a bad row never reaches Review.
 */
export function inboundDecision(row) {
  const d = row && typeof row === "object" ? row.decision : null;
  if (!d || typeof d !== "object" || typeof d.kind !== "string" || !KIND.test(d.kind)) return null;
  if (d.label !== undefined && (typeof d.label !== "string" || d.label.length > 80 || CONTROL.test(d.label))) return null;
  try {
    const itemId = inboundItemId(row.source, row.key);
    return { id: DECISION_PREFIX + itemId, itemId, kind: d.kind, label: d.label ?? null };
  } catch {
    return null;
  }
}

// -------------------------------------------------------------- cache ownership

/** True for a path (relative to the state root) that the host owns. */
export function isHostStatePath(relative) {
  const norm = String(relative ?? "").replace(/\\/g, "/").replace(/^\.\//, "");
  return HOST_STATE_FILES.includes(norm);
}

/** A cache file a source declares, relative to the cache root. No absolute path, drive, empty or ".." segment. */
export function isSafeCachePath(p) {
  if (typeof p !== "string" || !p || /^([a-zA-Z]:|[\\/])/.test(p)) return false;
  return !p.split(/[\\/]/).some((seg) => seg === ".." || seg === "");
}

// ----------------------------------------------------------------- saved links

const clean = (v) => (typeof v === "string" ? v : "");

/**
 * Read a saved Inbound link: a full URL, a path with a query, or a bare query.
 * The first value of `tab` and `filter` wins. A `tab` that is not one of `tabs` is
 * dropped (the page then opens its default); a `filter` is returned as written,
 * since the table owns which filters exist.
 */
export function parseInboundLink(input, tabs = []) {
  const text = String(input ?? "");
  const query = (text.includes("?") ? text.slice(text.indexOf("?") + 1) : text).split("#")[0];
  const params = new URLSearchParams(query);
  const tab = clean(params.get("tab"));
  return { tab: tab && tabs.includes(tab) ? tab : null, filter: clean(params.get("filter")) };
}

/** The canonical Inbound link for a tab and filter, encoded so it round-trips through parseInboundLink. */
export function inboundLink({ tab = "", filter = "" } = {}) {
  const params = new URLSearchParams();
  if (tab) params.set("tab", tab);
  if (filter) params.set("filter", filter);
  const query = params.toString();
  return query ? `${INBOUND_ROUTE}?${query}` : INBOUND_ROUTE;
}

// ------------------------------------------------------------ outward actions

const lower = (v) => (typeof v === "string" ? v.trim().toLowerCase() : "");

/**
 * Compare what an outward action showed the user (`declared`) with what is true
 * right now (`current`, read by the caller immediately before it acts). It fails
 * closed: an account or repository that cannot be read now is a refusal, not a pass.
 * `declared` and `current` are `{ owner, repo, account }`; logins and names compare
 * case-insensitively, as GitHub treats them.
 */
export function checkOutwardTarget(declared, current) {
  const refuse = (code, message) => ({ ok: false, code, message });
  if (!lower(declared?.account)) return refuse("account-unspecified", "The action did not say which account it runs as, so nothing was sent.");
  if (!lower(declared?.owner) || !lower(declared?.repo)) return refuse("repository-unspecified", "The action did not say which repository it targets, so nothing was sent.");
  if (!lower(current?.account)) return refuse("account-unknown", "The account that would act could not be confirmed, so nothing was sent.");
  if (lower(current.account) !== lower(declared.account)) {
    return refuse("account-mismatch", `The action was approved as '${declared.account}' but would run as '${current.account}'. Nothing was sent.`);
  }
  if (!lower(current?.owner) || !lower(current?.repo)) return refuse("repository-unknown", "The target repository could not be confirmed, so nothing was sent.");
  if (lower(current.owner) !== lower(declared.owner) || lower(current.repo) !== lower(declared.repo)) {
    return refuse("repository-mismatch", `The action was approved for '${declared.owner}/${declared.repo}' but would reach '${current.owner}/${current.repo}'. Nothing was sent.`);
  }
  return { ok: true };
}
