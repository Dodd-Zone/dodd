const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function trustedHosts(): Set<string> {
  const extra = (process.env.DODD_TRUSTED_HOSTS ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  return new Set([...LOOPBACK, ...extra]);
}

function hostnameOf(hostHeader: string | null): string {
  if (!hostHeader) return "";
  // "[::1]:38472" -> "[::1]", "localhost:38472" -> "localhost"
  if (hostHeader.startsWith("[")) return hostHeader.slice(0, hostHeader.indexOf("]") + 1);
  return hostHeader.split(":")[0];
}

/** The existing dashboard transport boundary, shared by middleware and action adapters. */
export function dashboardRequestError(req: Request): string | undefined {
  const safe = SAFE_METHODS.has(req.method);
  const remoteWrites = process.env.DODD_ALLOW_REMOTE_WRITES === "1";
  if (!safe && remoteWrites) return;

  const host = req.headers.get("host");
  if (!trustedHosts().has(hostnameOf(host).toLowerCase())) {
    return safe
      ? "The dashboard only answers on localhost. Add this host to DODD_TRUSTED_HOSTS to allow it."
      : "Writes are only accepted on localhost. Open the dashboard on the computer it runs on. If this is a name you gave that computer yourself, add it to DODD_TRUSTED_HOSTS and restart Dodd; never add the address of a tunnel.";
  }
  if (safe) return;

  const origin = req.headers.get("origin");
  if (!origin) return;
  let originHost = "";
  try {
    originHost = new URL(origin).host;
  } catch { /* refuse malformed origins */ }
  if (originHost !== host) {
    return `Cross-origin write refused (origin ${origin}). Use the dashboard at http://${host}.`;
  }
}

/**
 * True only for a write the dashboard page itself sent from a browser: an Origin
 * whose host is the request's Host, and Sec-Fetch-Site: same-origin. CLI callers
 * (curl, scripts, agents' fetches) send neither by default, so actions that need
 * a person's click (approving a lesson change) refuse them. Behind a remote-access
 * pack this still holds: its gateway checks the public Origin, then rewrites
 * Origin and Host together to the loopback address and forwards Sec-Fetch-Site
 * unchanged. Header values can be forged by a local process; this binds the
 * action to the page, not to a person (docs/lessons.md, "Approving lesson changes").
 */
export function sameOriginBrowserRequest(req: Request): boolean {
  const origin = req.headers.get("origin");
  const host = req.headers.get("host");
  if (!origin || !host || req.headers.get("sec-fetch-site") !== "same-origin") return false;
  // The Host must be one the dashboard trusts (loopback, or DODD_TRUSTED_HOSTS), even with
  // DODD_ALLOW_REMOTE_WRITES=1: otherwise a DNS-rebinding page on its own name would match itself.
  if (!trustedHosts().has(hostnameOf(host).toLowerCase())) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}
