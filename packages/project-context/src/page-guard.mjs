// Loaded before a page's script (`node --import`, page-renew.ts). A script can import another file at any time, so the
// approval is checked where Node loads code: only the approved files, each with the bytes that were approved, and Node's own modules.
// `?files=` holds [[file URL, SHA-256], …]. A thread and a `fork` of the script get this file, too; another program it starts doesn't.
import { createHash } from "node:crypto";
import { registerHooks } from "node:module";

const approved = new Map(JSON.parse(Buffer.from(new URL(import.meta.url).searchParams.get("files"), "base64url").toString("utf8")));

registerHooks({
  load(url, context, next) {
    if (url.startsWith("node:")) return next(url, context);
    const want = approved.get(url.split(/[?#]/)[0]);
    const loaded = want ? next(url, context) : null;
    // What is compared is what runs.
    if (!loaded?.source || createHash("sha256").update(loaded.source).digest("hex") !== want) throw new Error(`[dodd:not-approved] ${url}`);
    return loaded;
  },
});
