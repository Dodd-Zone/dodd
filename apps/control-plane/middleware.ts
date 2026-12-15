// Request guard for the dashboard. The dashboard has no login, and its routes read
// private data (session transcripts, tasks, job logs, any file under content/) and
// several spend tokens or change state (job trigger/enable, capture, mark-read,
// mission status, triage). Every request, whatever its method and whether it is an
// API call or a page, is accepted only when it is addressed to this machine: the Host
// must be a loopback name (or one in DODD_TRUSTED_HOSTS). That is what defeats DNS
// rebinding: a page on an attacker's hostname that is re-pointed at 127.0.0.1 still
// sends the attacker's name as Host, for reads as well as writes. A write must also
// pass the Origin check: when a browser sends an Origin, it is the dashboard itself
// (no cross-site POSTs from other tabs). CLI callers like curl send no Origin and pass
// on Host.
//
// Only the static assets under /_next/static and /_next/image and the favicon skip the
// guard (see the matcher). Dodd's own callers (hooks, the MCP server, the widget,
// `dodd doctor`, the release smoke test) address 127.0.0.1 or localhost, so they pass.
// A gateway in front of the dashboard (a remote-access pack) must forward Host as a
// loopback name, as that pack does (127.0.0.1:<port>), or list its name in
// DODD_TRUSTED_HOSTS.
//
// The dev server binds 127.0.0.1, so this mostly matters if someone binds a LAN
// interface on purpose (`next dev -H 0.0.0.0`): the LAN then gets no access at all
// unless the name it uses is trusted. DODD_ALLOW_REMOTE_WRITES=1 skips the guard for
// writes only (reads keep the Host check).
//
// DODD_TRUSTED_HOSTS (comma-separated hostnames, e.g. "dash.dodd,stage.dodd") adds
// names that resolve to this machine (a hosts-file entry) to the loopback set. The
// Host and Origin checks still run, so only those exact names are accepted.
import { NextResponse, type NextRequest } from "next/server";
import { buildCsp, CSP_HEADER, cspMode, makeNonce } from "./lib/csp";
import { dashboardRequestError } from "./lib/dashboard-request";

/**
 * Let the request through, with the page Content-Security-Policy (lib/csp.ts) on pages
 * (not on /api JSON). The nonce goes to Next on the request headers so it can stamp its
 * own scripts; the policy goes back on the response.
 */
function pass(req: NextRequest) {
  const mode = cspMode();
  if (mode === "off" || req.nextUrl.pathname.startsWith("/api/")) return NextResponse.next();
  const nonce = makeNonce();
  const policy = buildCsp(nonce);
  const headers = new Headers(req.headers);
  headers.set("x-nonce", nonce);
  headers.set(CSP_HEADER[mode], policy);
  const res = NextResponse.next({ request: { headers } });
  res.headers.set(CSP_HEADER[mode], policy);
  return res;
}

export function middleware(req: NextRequest) {
  const error = dashboardRequestError(req);
  return error ? NextResponse.json({ error }, { status: 403 }) : pass(req);
}

// Every path except Next's static assets and the favicon, so pages and API reads are covered too.
export const config = { matcher: "/((?!_next/static|_next/image|favicon.ico).*)" };
