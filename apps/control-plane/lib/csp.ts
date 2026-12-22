// Content-Security-Policy for the dashboard's pages (middleware.ts applies it).
//
// The dashboard renders Markdown from many sources (notes, transcripts, reports,
// pasted web pages). The renderer sanitises it, and this policy is the second layer:
// if markup that runs script ever got through, the browser still refuses to run it.
//
//   script-src   'self' plus a per-request nonce and 'strict-dynamic'. Next puts the nonce on
//                its own bootstrap scripts (the layout is force-dynamic, so every page is
//                rendered per request); an injected <script> or onclick= has no nonce and is
//                blocked. 'unsafe-eval' only in `next dev` (React's dev tools need it).
//   style-src    'self' 'unsafe-inline': React sets style="..." attributes all over the UI and
//                the CSS files are self-hosted. A style cannot run script.
//   img-src      'self' data: blob: https: because a picture from another website may be loaded
//                from rendered Markdown, though only after a click: until then the page holds a
//                button and no address to fetch (lib/outside-pictures.ts). One listener set by our
//                own script answers it, so it works in "enforce" too; an http: picture does not load there.
//   connect-src  'self': every fetch goes to the dashboard's own API.
//   object-src 'none', base-uri 'self', form-action 'self', frame-ancestors 'none'.
//
// DODD_CSP picks the mode: "enforce" (Content-Security-Policy header), "report-only"
// (violations are logged in the browser console, nothing is blocked) or "off".
// DODD_CSP_EXTRA adds sources to script-src, e.g. a mod that loads a remote script.

export type CspMode = "enforce" | "report-only" | "off";

/** Which mode applies. The default is set here so the docs and the tests read one place. */
export const DEFAULT_CSP_MODE: CspMode = "report-only";

export function cspMode(env: NodeJS.ProcessEnv = process.env): CspMode {
  const v = (env.DODD_CSP ?? "").trim().toLowerCase();
  if (v === "enforce" || v === "report-only" || v === "off") return v;
  if (v === "0" || v === "false" || v === "no") return "off";
  return DEFAULT_CSP_MODE;
}

/** A fresh nonce: 16 random bytes, base64. Works in the Edge runtime. */
export function makeNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

/** Extra script sources from DODD_CSP_EXTRA: origins or keywords, space or comma separated, nothing with `;`. */
function extraSources(env: NodeJS.ProcessEnv): string[] {
  return (env.DODD_CSP_EXTRA ?? "")
    .split(/[\s,]+/)
    .filter((s) => s && /^[A-Za-z0-9:/._*'-]+$/.test(s) && s !== "'unsafe-inline'" && s !== "'unsafe-eval'");
}

export function buildCsp(nonce: string, env: NodeJS.ProcessEnv = process.env): string {
  const dev = env.NODE_ENV !== "production";
  const script = ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", ...(dev ? ["'unsafe-eval'"] : []), ...extraSources(env)];
  return [
    "default-src 'self'",
    `script-src ${script.join(" ")}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

export const CSP_HEADER = {
  enforce: "content-security-policy",
  "report-only": "content-security-policy-report-only",
} as const;
