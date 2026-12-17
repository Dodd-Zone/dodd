---
type: Security
summary: "Dependency security updates — Next.js 15.5.31, js-yaml, and patched transitive packages"
---

## What changed
- The dashboard moves from Next.js 15.5.19 to 15.5.31. Sharp, Next's optional
  image library, moves from 0.34.5 to 0.35.6.
- js-yaml moves from 3.14.2 to 3.15.3 and from 4.2.0 to 4.3.3. A comparison of
  load and dump output on 1,317 frontmatter blocks found no difference.
- Patched transitive versions: cross-spawn 7.1.2, hono 4.13.27,
  @hono/node-server 2.1.13, body-parser 2.4.0, semver 7.8.6, esbuild 0.28.2,
  nanoid 3.3.20 and source-map-js 1.3.0.
- Next pins PostCSS to 8.4.31. A scoped `pnpm.overrides` entry
  (`next>postcss`) now resolves PostCSS 8.5.35 for Next instead.
