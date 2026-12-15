// Synthetic pack-host fixture. Invented packs and bytes only: no real pack, workspace, path or secret.

import { artifactIdentityOf, parsePackManifest } from "../pack-host.mjs";

/** A manifest as YAML text, the way a pack ships it (the `acme-feed` provider mirrors the dashboardProvider entry shape). */
export const FEED_MANIFEST_YAML = `
schema: dodd.pack/1
id: acme-feed
version: 1.2.0
label: Acme feed
packApi: 1
host:
  core: ">=0.50.0 <1.0.0"
platforms: [win32, darwin, linux]
requires:
  capabilities: [task.get]
  secrets: [ACME_FEED_TOKEN]
dependencies:
  optional:
    acme-charts: ">=1.0.0 <2.0.0"
contributions:
  - { id: inbound, type: provider, entry: dist/provider.cjs }
  - { id: reviews-page, type: page }
  - { id: charts-tab, type: page, needs: [acme-charts] }
config:
  scope: project
  fields:
    site: { type: string, required: true }
    days: { type: number, default: 7 }
    token: { type: string, secret: true }
issues:
  destination: https://example.invalid/acme/feed/issues
`;

/** Build a manifest object with overrides merged over a small base. */
export function manifest(over = {}) {
  const base = {
    schema: "dodd.pack/1",
    id: "acme-base",
    version: "1.0.0",
    packApi: 1,
    host: { core: ">=0.50.0 <1.0.0" },
    contributions: [{ id: "main", type: "job" }],
  };
  const r = parsePackManifest({ ...base, ...over });
  if (!r.ok) throw new Error(`fixture manifest invalid: ${JSON.stringify(r.errors)}`);
  return r.manifest;
}

export const bytesOf = (id, version) => Buffer.from(`synthetic artifact ${id}@${version}\n`);

/** An installed entry whose artifact identity is that of its synthetic bytes. */
export function installedOf(m, extra = {}) {
  return { manifest: m, artifact: artifactIdentityOf(bytesOf(m.id, m.version)), ...extra };
}

/** A parsed-lock stand-in pinning exactly the given manifests' synthetic bytes. */
export function lockOf(manifests, { enabled = {} } = {}) {
  const packs = new Map();
  for (const m of manifests) packs.set(m.id, { version: m.version, source: "synthetic", artifact: artifactIdentityOf(bytesOf(m.id, m.version)), enabled: enabled[m.id] !== false });
  return { schema: "dodd.packs.lock/1", packs };
}

export const HOST_0_50 = { coreVersion: "0.50.0", packApis: [1], platform: "linux", capabilities: ["task.get", "project.read"] };
