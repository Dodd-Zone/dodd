// Fixture for migrations.selftest.mjs (not a real migration): a consent migration. It runs only when named
// (migrate.mjs --apply 0902), and --skip records it as declined.
import fs from 'node:fs';
import path from 'node:path';

export const id = '0902-fixture-consent';
export const title = 'Fixture: write fixture-consent.txt, only with a yes';
export const consent = true;

const FILE = 'fixture-consent.txt';

export function detect(ctx) {
  if (fs.existsSync(path.join(ctx.ws, FILE))) return { needed: false };
  return { needed: true, plan: `write ${FILE}`, writes: [{ op: 'write', path: FILE }] };
}

export function apply(ctx) {
  ctx.writeFile(path.join(ctx.ws, FILE), 'yes\n');
  return { changed: [FILE] };
}
