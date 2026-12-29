// The request guard (middleware.ts): every method needs a trusted Host, writes also
// need a matching Origin. S-03 of the security review: reads used to skip the Host
// check, so a DNS-rebinding page could read every GET route.
//
//   pnpm --filter @dodd/control-plane selftest

import { NextRequest } from "next/server";
import { config, middleware } from "../middleware";
import { dashboardRequestError } from "../lib/dashboard-request";
import { cspMode, DEFAULT_CSP_MODE } from "../lib/csp";

let pass = 0;
let total = 0;
function check(name: string, cond: boolean, detail = "") {
  total += 1;
  if (cond) pass += 1;
  console.log(`${cond ? "OK  " : "FAIL"} ${name}${!cond && detail ? `  (${detail})` : ""}`);
}

function status(method: string, host: string | null, extra: Record<string, string> = {}, urlPath = "/api/sessions"): number {
  const headers: Record<string, string> = { ...extra };
  if (host !== null) headers.host = host;
  const res = middleware(new NextRequest(`http://127.0.0.1:38472${urlPath}`, { method, headers }));
  // NextResponse.next() has status 200; a refusal is 403.
  return res.status;
}

delete process.env.DODD_TRUSTED_HOSTS;
delete process.env.DODD_ALLOW_REMOTE_WRITES;
process.env.JARVIS_ALLOW_REMOTE_WRITES = "1";
check("a stale remote-write alias cannot authorize a write", status("POST", "evil.test") === 403);
delete process.env.JARVIS_ALLOW_REMOTE_WRITES;

// Reads: the Host check now runs.
for (const m of ["GET", "HEAD", "OPTIONS"]) {
  check(`${m} with a foreign Host is refused`, status(m, "evil.test") === 403);
  check(`${m} with a foreign Host and port is refused`, status(m, "evil.test:38472") === 403);
  check(`${m} with a lookalike Host is refused`, status(m, "localhost.evil.test") === 403);
  check(`${m} with no Host is refused`, status(m, null) === 403);
}
check("a page (not only /api) is guarded", status("GET", "evil.test", {}, "/library") === 403);
check("a session transcript read with a foreign Host is refused", status("GET", "rebind.example", {}, "/api/sessions?detail=abc") === 403);
for (const host of ["localhost", "localhost:38472", "127.0.0.1", "127.0.0.1:38472", "[::1]", "[::1]:38472", "LOCALHOST:3000"]) {
  check(`GET with Host ${host} passes`, status("GET", host) === 200);
}
check("GET with the gateway's Host (127.0.0.1:port) and no Origin passes", status("GET", "127.0.0.1:38472", { "x-forwarded-for": "1.2.3.4" }) === 200);

// Writes behave as before.
check("POST with a foreign Host is refused", status("POST", "evil.test") === 403);
const refused = dashboardRequestError(new Request("http://127.0.0.1:38472/api/sessions", { method: "POST", headers: { host: "evil.test" } })) ?? "";
check("the refusal of a write says where to open the dashboard, and never to turn the check off", /Open the dashboard on the computer it runs on/.test(refused) && !refused.includes("REMOTE_WRITES"), refused);
check("POST with Host localhost and no Origin passes", status("POST", "localhost:38472") === 200);
check("POST with a matching Origin passes", status("POST", "localhost:38472", { origin: "http://localhost:38472" }) === 200);
check("POST with a cross-origin Origin is refused", status("POST", "localhost:38472", { origin: "http://evil.test" }) === 403);
check("DELETE with a foreign Host is refused", status("DELETE", "evil.test") === 403);

// Trusted hosts keep both checks.
process.env.DODD_TRUSTED_HOSTS = "dash.dodd, Stage.Dodd";
check("a trusted host passes a read", status("GET", "dash.dodd:38472") === 200);
check("a trusted host passes a read (case-insensitive list)", status("GET", "stage.dodd") === 200);
check("a host that is not listed is still refused", status("GET", "other.dodd") === 403);
check("a trusted host passes a write on a matching Origin", status("POST", "dash.dodd", { origin: "http://dash.dodd" }) === 200);
check("a trusted host with a foreign Origin is refused for a write", status("POST", "dash.dodd", { origin: "http://evil.test" }) === 403);
delete process.env.DODD_TRUSTED_HOSTS;

// The remote-writes switch skips the guard for writes only; reads keep the Host check.
process.env.DODD_ALLOW_REMOTE_WRITES = "1";
check("DODD_ALLOW_REMOTE_WRITES lets a write through", status("POST", "evil.test") === 200);
check("DODD_ALLOW_REMOTE_WRITES does not open reads to a foreign Host", status("GET", "evil.test") === 403);
delete process.env.DODD_ALLOW_REMOTE_WRITES;

// The matcher covers pages and API routes, and leaves Next's static assets alone.
const matcher = new RegExp(`^${config.matcher}$`);
const matches = (p: string) => matcher.test(p);
check("the matcher covers /api routes", matches("/api/sessions"));
check("the matcher covers pages", matches("/library") && matches("/"));
check("the matcher skips /_next/static assets", !matches("/_next/static/chunks/main.js"));
check("the matcher skips /_next/image", !matches("/_next/image"));

// Content-Security-Policy on pages (lib/csp.ts).
const page = (host = "localhost", urlPath = "/library") =>
  middleware(new NextRequest(`http://127.0.0.1:38472${urlPath}`, { method: "GET", headers: { host } }));
const cspOf = (res: Response, name: string) => res.headers.get(name) ?? "";
delete process.env.DODD_CSP;
delete process.env.DODD_CSP_EXTRA;
{
  const res = page();
  const rep = cspOf(res, "content-security-policy-report-only");
  check(`the default mode is ${DEFAULT_CSP_MODE}`, cspMode({}) === DEFAULT_CSP_MODE);
  check("report-only: a page gets the report-only header", rep.includes("script-src") && cspOf(res, "content-security-policy") === "");
  check("policy: script-src has a nonce, strict-dynamic and no unsafe-inline", /script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/.test(rep) && !/script-src[^;]*unsafe-inline/.test(rep), rep);
  check("policy: default-src, connect-src and frame-ancestors are closed", rep.includes("default-src 'self'") && rep.includes("connect-src 'self'") && rep.includes("frame-ancestors 'none'") && rep.includes("object-src 'none'"), rep);
  const nonce1 = /nonce-([^']+)/.exec(rep)?.[1];
  const nonce2 = /nonce-([^']+)/.exec(cspOf(page(), "content-security-policy-report-only"))?.[1];
  check("the nonce is new for every request", !!nonce1 && !!nonce2 && nonce1 !== nonce2);
  check("the nonce reaches Next on the request headers", res.headers.get("x-middleware-request-x-nonce") === nonce1, String(res.headers.get("x-middleware-request-x-nonce")));
  check("an /api JSON response gets no CSP", cspOf(page("localhost", "/api/sessions"), "content-security-policy-report-only") === "");
  check("a refused request has no CSP", cspOf(page("evil.test"), "content-security-policy-report-only") === "");
  process.env.DODD_CSP = "enforce";
  const enf = page();
  check("enforce: the enforcing header is set, the report-only one is not", cspOf(enf, "content-security-policy").includes("script-src") && cspOf(enf, "content-security-policy-report-only") === "");
  process.env.DODD_CSP = "off";
  const off = page();
  check("off: no CSP header", cspOf(off, "content-security-policy") === "" && cspOf(off, "content-security-policy-report-only") === "");
  process.env.DODD_CSP = "enforce";
  process.env.DODD_CSP_EXTRA = "https://cdn.example.com 'unsafe-inline' bad;value";
  const extra = cspOf(page(), "content-security-policy");
  check("DODD_CSP_EXTRA adds an origin to script-src", /script-src[^;]*https:\/\/cdn\.example\.com/.test(extra), extra);
  check("DODD_CSP_EXTRA cannot add unsafe-inline or a second directive", !/script-src[^;]*unsafe-inline/.test(extra) && !extra.includes("bad;value"), extra);
  process.env.DODD_CSP = "bogus";
  check("an unknown DODD_CSP value falls back to the default", cspMode() === DEFAULT_CSP_MODE);
  delete process.env.DODD_CSP;
  delete process.env.DODD_CSP_EXTRA;
}

console.log(`\n${pass}/${total} middleware checks passed`);
process.exit(pass === total ? 0 : 1);
