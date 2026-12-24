// The masker of all pages: "•••" for each secret in a text that reaches one. What counts as a secret, what is
// hidden without need and what stays readable: packages/core-lib/src/mask-secrets.mjs.
// Plain ESM: the session readers in scripts/ use it under bare node.

export { maskSecrets } from "@dodd/core-lib/mask-secrets";
